// Run from the repository root with node --test tests/safe-boot.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';
import { getPlatformProxy } from 'wrangler';
import { getUpcomingTransitions } from '../agent/src/scheduler.ts';

test('policy forms persist safe boot and the device API returns both policy variants', async (t) => {
	const platform = await getPlatformProxy({ persist: false });
	t.after(() => platform.dispose());
	const db = platform.env.DB;
	for (const file of (await readdir('drizzle')).filter(f => f.endsWith('.sql')).sort()) {
		const sql = await readFile('drizzle/' + file, 'utf8');
		for (const statement of sql.split('--> statement-breakpoint')) {
			if (statement.trim()) await db.prepare(statement.trim()).run();
		}
	}
	const vite = await createServer({
		configFile: false,
		resolve: { alias: { $lib: resolve('src/lib') } },
		server: { middlewareMode: true, hmr: false }
	});
	t.after(() => vite.close());
	const { actions, load } = await vite.ssrLoadModule('/src/routes/policies/+page.server.ts');
	const { GET } = await vite.ssrLoadModule('/src/routes/api/device/[deviceId]/schedules/+server.ts');

	async function save(action, checked) {
		const body = new URLSearchParams({ id: '1', display_name: 'Test', name: 'unrestricted', wifi_config_disabled: 'on' });
		if (checked) body.set('safe_boot_disabled', 'on');
		const request = new Request('http://localhost/policies', { method: 'POST', body });
		assert.deepEqual(await actions[action]({ request, platform }), { success: true });
		const { policies } = await load({ platform });
		assert.equal(policies[0].config.safeBootDisabled, checked);
		assert.equal(policies[0].config.wifiConfigDisabled, true);
	}

	await save('create', true);
	await db.prepare("INSERT INTO devices (name, device_token, created_at, updated_at) VALUES ('test', 'fixture', '', '')").run();
	await db.prepare("INSERT INTO schedules (policy_id, days_of_week, start_time, end_time, created_at, updated_at) VALUES (1, '[1]', '10:00', '11:00', '', '')").run();
	for (const checked of [false, true]) {
		await save('update', checked);
		const request = new Request('http://localhost/', { headers: { Authorization: 'Bearer fixture' } });
		const response = await GET({ request, platform, params: { deviceId: '1' } });
		assert.equal(response.status, 200);
		const data = await response.json();
		assert.equal(data.defaultPolicy.config.safeBootDisabled, checked);
		assert.equal(data.schedules[0].policy.config.safeBootDisabled, checked);
	}
});

test('overnight alarms carry the active policy at start and restore the default at end', (t) => {
	t.mock.method(Date, 'now', () => Date.parse('2026-01-05T21:00:00Z'));
	const data = {
		defaultPolicy: { name: 'default', config: { safeBootDisabled: false } },
		schedules: [{
			enabled: true, timezone: 'UTC', daysOfWeek: [1], startTime: '22:00', endTime: '06:00',
			priority: 1, policy: { name: 'night', config: { safeBootDisabled: true } }
		}]
	};
	const events = getUpcomingTransitions(JSON.parse(JSON.stringify(data)));
	assert.deepEqual(events.map(e => [new Date(e.timeMs).toISOString(), e.config.safeBootDisabled]), [
		['2026-01-05T22:00:00.000Z', true],
		['2026-01-06T06:00:00.000Z', false]
	]);
});

test('manual sync forwards the policy, respects ownership and surfaces Android errors', async (t) => {
	const vite = await createServer({
		configFile: false,
		server: { middlewareMode: true, hmr: false },
		ssr: { noExternal: true },
		plugins: [{
			name: 'mock-agent-boundaries',
			enforce: 'pre',
			resolveId(id) {
				if (id === 'expo' || id === '@react-native-async-storage/async-storage') return '\0fixture';
			},
			load(id) {
				if (id !== '\0fixture') return;
				return `
					export const state = { owner: true, applied: [], active: [] };
					export default {
						getItem: key => key === 'slowdm_config' ? '{}' : null,
						setItem(key, value) {
							if (key === 'slowdm_active_policy') state.active.push(value);
						}
					};
					export const requireNativeModule = () => ({
						isDeviceOwner: () => state.owner,
						saveConfigAndStartSync() {},
						saveSchedules: json => { state.cache = json; },
						readSchedules: () => state.cache,
						applyPolicy(json) {
							if (state.reject) throw Error('Android rejected restriction');
							state.applied.push(JSON.parse(json));
						},
						blockSelfUninstall() {},
						cancelAllAlarms() {},
						scheduleAlarm() {}
					});
				`;
			}
		}]
	});
	t.after(() => vite.close());
	const { performSync } = await vite.ssrLoadModule('/agent/src/sync.ts');
	const { state } = await vite.ssrLoadModule('\0fixture');
	t.mock.method(globalThis, 'fetch', async () => {
		if (state.offline) throw Error('Offline');
		return Response.json({ defaultPolicy: { name: 'test', config: state.config }, schedules: [] });
	});
	const policies = [{ safeBootDisabled: true }, { safeBootDisabled: false }, {}];
	for (const policy of policies) {
		state.config = policy;
		assert.deepEqual(await performSync(), { success: true, policyName: 'test' });
		assert.deepEqual(JSON.parse(state.cache).defaultPolicy.config, policy);
	}
	state.offline = true;
	state.cache = JSON.stringify({ defaultPolicy: { name: 'cached', config: policies[0] }, schedules: [] });
	assert.equal((await performSync()).policyName, 'cached');
	state.owner = false;
	assert.equal((await performSync()).success, false);
	state.owner = true;
	state.reject = true;
	assert.match((await performSync()).error, /Android rejected/);
	assert.deepEqual(state.applied, [...policies, policies[0]]);
	assert.deepEqual(state.active, ['test', 'test', 'test', 'cached']);
});

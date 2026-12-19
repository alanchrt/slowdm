import { requireNativeModule } from 'expo';

const DevicePolicyModule = requireNativeModule('DevicePolicy');

export function isDeviceOwner(): boolean {
  return DevicePolicyModule.isDeviceOwner();
}

export function applyPolicy(configJson: string): void {
  DevicePolicyModule.applyPolicy(configJson);
}

export function getInstalledPackages(): string[] {
  return DevicePolicyModule.getInstalledPackages();
}

export function saveSchedules(response: string): void {
  DevicePolicyModule.saveSchedules(response);
}

export function readSchedules(): string | null {
  return DevicePolicyModule.readSchedules();
}

export function scheduleAlarm(triggerAtMillis: number, policyJson: string): void {
  DevicePolicyModule.scheduleAlarm(triggerAtMillis, policyJson);
}

export function cancelAllAlarms(): void {
  DevicePolicyModule.cancelAllAlarms();
}

export function blockSelfUninstall(): void {
  DevicePolicyModule.blockSelfUninstall();
}

export function readConfigFile(): string | null {
  return DevicePolicyModule.readConfigFile();
}

export function saveConfigAndStartSync(configJson: string): void {
  DevicePolicyModule.saveConfigAndStartSync(configJson);
}

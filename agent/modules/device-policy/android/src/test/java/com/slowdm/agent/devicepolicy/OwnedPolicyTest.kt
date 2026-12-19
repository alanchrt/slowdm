package com.slowdm.agent.devicepolicy

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.os.UserManager
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.mockito.Mockito.*

class OwnedPolicyTest {
    private val context = mock(Context::class.java)
    private val admin = mock(ComponentName::class.java)
    private val dpm = mock(DevicePolicyManager::class.java)
    private val users = mock(UserManager::class.java)
    private val editor = mock(SharedPreferences.Editor::class.java, RETURNS_SELF)
    private val key = UserManager.DISALLOW_SAFE_BOOT
    private val enabled = """{"safeBootDisabled":true}"""
    private val disabled = """{"safeBootDisabled":false}"""

    @Before fun setup() {
        val prefs = mock(SharedPreferences::class.java)
        `when`(context.packageName).thenReturn("com.slowdm.agent")
        `when`(context.getSharedPreferences("slowdm", Context.MODE_PRIVATE)).thenReturn(prefs)
        `when`(prefs.edit()).thenReturn(editor)
        `when`(context.getSystemService(Context.USER_SERVICE)).thenReturn(users)
        `when`(dpm.isDeviceOwnerApp("com.slowdm.agent")).thenReturn(true)
    }

    private fun apply(json: String) = OwnedPolicy.begin(context, dpm, admin, json)

    @Test fun switchingPoliciesClearsRestrictionAndUpdatesBootCache() {
        `when`(users.hasUserRestriction(key)).thenReturn(true, false)
        assertEquals(true, apply(enabled).getBoolean("safeBootDisabled"))
        apply(disabled)
        val order = inOrder(dpm, editor)
        order.verify(editor).putString("last_policy_json", enabled)
        order.verify(dpm).addUserRestriction(admin, key)
        order.verify(editor).putString("last_policy_json", disabled)
        order.verify(dpm).clearUserRestriction(admin, key)
    }

    @Test fun legacyPolicyClearsRestriction() {
        apply("{}")
        verify(dpm).clearUserRestriction(admin, key)
    }

    @Test fun backgroundAndAlarmEvaluationUseLatestScheduleAndLegacyDefault() {
        val data = JSONObject("""
            {"defaultPolicy":{"config":{}},"schedules":[{
                "timezone":"UTC","daysOfWeek":[1],"startTime":"22:00","endTime":"06:00",
                "policy":{"config":$enabled}
            }]}
        """)
        val midnightTuesday = 1767657600000L // 2026-01-06 UTC
        `when`(users.hasUserRestriction(key)).thenReturn(true, false)
        apply(ScheduleEvaluator.activePolicy(data, midnightTuesday)!!.toString())
        apply(ScheduleEvaluator.activePolicy(data, midnightTuesday + 6 * 3600000L)!!.toString())
        verify(dpm).addUserRestriction(admin, key)
        verify(dpm).clearUserRestriction(admin, key)
    }

    @Test fun backgroundApplicationPropagatesRejection() {
        `when`(context.getSystemService(Context.DEVICE_POLICY_SERVICE)).thenReturn(dpm)
        doThrow(SecurityException()).`when`(dpm).addUserRestriction(any(), eq(key))
        mockConstruction(ComponentName::class.java).use {
            assertThrows(SecurityException::class.java) { PolicyApplier.apply(context, enabled) }
        }
        verify(dpm).addUserRestriction(any(), eq(key))
    }

    @Test fun nonOwnerCannotChangeRestrictionsOrCache() {
        `when`(dpm.isDeviceOwnerApp("com.slowdm.agent")).thenReturn(false)
        assertThrows(IllegalStateException::class.java) { apply(enabled) }
        verify(dpm).isDeviceOwnerApp("com.slowdm.agent")
        verifyNoMoreInteractions(dpm, editor)
    }

    @Test fun androidRejectionIsNotSuccess() {
        doThrow(SecurityException()).`when`(dpm).clearUserRestriction(admin, key)
        assertThrows(SecurityException::class.java) { apply(disabled) }
        assertThrows(IllegalStateException::class.java) { apply(enabled) }
    }
}

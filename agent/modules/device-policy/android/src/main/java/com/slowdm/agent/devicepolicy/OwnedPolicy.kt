package com.slowdm.agent.devicepolicy

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.UserManager
import org.json.JSONObject

/** Common entry point for manual sync, background sync, transitions and boot recovery. */
internal object OwnedPolicy {
    @Synchronized
    fun begin(context: Context, dpm: DevicePolicyManager, admin: ComponentName, configJson: String): JSONObject {
        check(dpm.isDeviceOwnerApp(context.packageName)) { "Cannot apply policy without device ownership" }
        val config = JSONObject(configJson)

        // Keep the desired policy for boot recovery even if an operation needs to be retried.
        context.getSharedPreferences("slowdm", Context.MODE_PRIVATE)
            .edit().putString("last_policy_json", configJson).apply()

        val disabled = config.optBoolean("safeBootDisabled", false)
        val key = UserManager.DISALLOW_SAFE_BOOT
        if (disabled) dpm.addUserRestriction(admin, key)
        else dpm.clearUserRestriction(admin, key)

        // The device owner's restriction is global. Check effective state, not just local admin keys.
        val users = context.getSystemService(Context.USER_SERVICE) as UserManager
        check(users.hasUserRestriction(key) == disabled) {
            "Android safe boot restriction does not match policy (disabled=$disabled)"
        }
        return config
    }
}

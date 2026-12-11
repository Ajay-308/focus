package expo.modules.appblocker

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.telecom.TelecomManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Calendar
import org.json.JSONObject

class AppBlockerModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext)
  private val prefs get() = context.getSharedPreferences("blocker", Context.MODE_PRIVATE)
  private val admin get() = ComponentName(context, AdminReceiver::class.java)

  private fun nextSixAm(): Long {
    val now = System.currentTimeMillis()
    return Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, 6)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (timeInMillis <= now) add(Calendar.DATE, 1)
    }.timeInMillis
  }

  private fun lockMap(key: String) =
    JSONObject(prefs.getString(key, "{}") ?: "{}")

  private fun migrateLegacyLock() {
    val legacyUntil = prefs.getLong("lockedUntil", 0L)
    if (legacyUntil == 0L) return

    if (legacyUntil > System.currentTimeMillis()) {
      val ruleLocks = lockMap("ruleLocks")
      val wordLocks = lockMap("wordLocks")
      val rules = JSONObject(prefs.getString("rules", "{}") ?: "{}")
      val words = prefs.getStringSet("words", emptySet()) ?: emptySet()
      val ruleKeys = rules.keys()
      while (ruleKeys.hasNext()) {
        val id = ruleKeys.next()
        if (!ruleLocks.has(id)) ruleLocks.put(id, legacyUntil)
      }
      words.forEach { if (!wordLocks.has(it)) wordLocks.put(it, legacyUntil) }
      prefs.edit()
        .putString("ruleLocks", ruleLocks.toString())
        .putString("wordLocks", wordLocks.toString())
        .remove("lockedUntil")
        .apply()
    } else {
      prefs.edit().remove("lockedUntil").apply()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("AppBlocker")
    AsyncFunction("getApps") {
      val pm = context.packageManager
      val dialer = (context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager).defaultDialerPackage
      val skip = listOf(context.packageName, "com.android.settings", dialer)
      pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        .filter { it.activityInfo.packageName !in skip }
        .map { mapOf("id" to it.activityInfo.packageName, "name" to it.loadLabel(pm).toString()) }
        .distinctBy { it["id"] }
        .sortedBy { it.getValue("name").lowercase() }
    }
    Function("getConfig") {
      migrateLegacyLock()
      mapOf(
        "rules" to prefs.getString("rules", "{}"),
        "words" to (prefs.getStringSet("words", emptySet()) ?: emptySet()).toList(),
        "ruleLocks" to prefs.getString("ruleLocks", "{}"),
        "wordLocks" to prefs.getString("wordLocks", "{}"),
        "hasImage" to File(context.filesDir, "block.jpg").exists()
      )
    }
    Function("setRule") { id: String, ruleJson: String ->
      val locks = lockMap("ruleLocks")
      if (locks.optLong(id, 0L) > System.currentTimeMillis()) {
        false
      } else {
        val rules = JSONObject(prefs.getString("rules", "{}") ?: "{}")
        if (ruleJson.isEmpty()) {
          rules.remove(id)
          locks.remove(id)
        } else {
          rules.put(id, JSONObject(ruleJson))
          locks.put(id, nextSixAm())
        }
        prefs.edit()
          .putString("rules", rules.toString())
          .putString("ruleLocks", locks.toString())
          .apply()
        true
      }
    }
    Function("addWord") { word: String ->
      val locks = lockMap("wordLocks")
      val words = (prefs.getStringSet("words", emptySet()) ?: emptySet()).toMutableSet()
      if (word in words || locks.optLong(word, 0L) > System.currentTimeMillis()) {
        false
      } else {
        words.add(word)
        locks.put(word, nextSixAm())
        prefs.edit()
          .putStringSet("words", words)
          .putString("wordLocks", locks.toString())
          .apply()
        true
      }
    }
    Function("removeWord") { word: String ->
      val locks = lockMap("wordLocks")
      val words = (prefs.getStringSet("words", emptySet()) ?: emptySet()).toMutableSet()
      if (locks.optLong(word, 0L) > System.currentTimeMillis()) {
        false
      } else {
        words.remove(word)
        locks.remove(word)
        prefs.edit()
          .putStringSet("words", words)
          .putString("wordLocks", locks.toString())
          .apply()
        true
      }
    }
    Function("setImage") { uri: String ->
      context.contentResolver.openInputStream(Uri.parse(uri))!!.use { input ->
        File(context.filesDir, "block.jpg").outputStream().use { input.copyTo(it) }
      }
    }
    Function("isEnabled") {
      val on = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
      on.contains(context.packageName + "/" + BlockerService::class.java.name)
    }
    Function("openSettings") {
      context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    Function("isAdmin") {
      (context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager).isAdminActive(admin)
    }
    Function("enableAdmin") {
      appContext.currentActivity?.startActivity(
        Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin))
      Unit
    }
  }
}
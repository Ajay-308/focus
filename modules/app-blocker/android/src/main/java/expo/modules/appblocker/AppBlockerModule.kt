package expo.modules.appblocker

import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Process
import android.provider.Settings
import android.telecom.TelecomManager
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.Calendar
import org.json.JSONObject

class AppBlockerModule : Module() {
  private data class UsageRow(val id: String, val name: String, val min: Int)

  private val context: Context get() = requireNotNull(appContext.reactContext)
  private val prefs get() = context.getSharedPreferences("blocker", Context.MODE_PRIVATE)
  private val admin get() = ComponentName(context, AdminReceiver::class.java)

  private fun nextResetTime(): Long {
    val now = System.currentTimeMillis()
    return Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, prefs.getInt("resetHour", 6))
      set(Calendar.MINUTE, prefs.getInt("resetMinute", 0))
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (timeInMillis <= now) add(Calendar.DATE, 1)
    }.timeInMillis
  }

  private fun lockMap(key: String) =
    JSONObject(prefs.getString(key, "{}") ?: "{}")

  private fun focusPinMatches(pin: String): Boolean {
    val salt = prefs.getString("focusPinSalt", null)?.let {
      Base64.decode(it, Base64.NO_WRAP)
    } ?: return false
    val expected = prefs.getString("focusPinHash", null)?.let {
      Base64.decode(it, Base64.NO_WRAP)
    } ?: return false
    val actual = MessageDigest.getInstance("SHA-256").digest(salt + pin.toByteArray(Charsets.UTF_8))
    return MessageDigest.isEqual(expected, actual)
  }

  private fun accessibilityEnabled(): Boolean {
    val enabled = Settings.Secure.getString(
      context.contentResolver,
      Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
    ).orEmpty()
    return enabled.contains("${context.packageName}/${BlockerService::class.java.name}")
  }

  private fun usageRows(back: Int): List<UsageRow> {
    require(back in 0..365) { "Usage history offset must be between 0 and 365 days." }
    val now = System.currentTimeMillis()
    val start = Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      add(Calendar.DATE, -back)
    }
    val end = (start.clone() as Calendar).apply { add(Calendar.DATE, 1) }
    val endMillis = minOf(end.timeInMillis, now)
    if (endMillis <= start.timeInMillis) return emptyList()

    return usageRowsInRange(start.timeInMillis, endMillis)
  }

  private fun usageRowsInRange(startMillis: Long, endMillis: Long): List<UsageRow> {
    if (endMillis <= startMillis) return emptyList()
    val stats = (context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager)
      .queryAndAggregateUsageStats(startMillis, endMillis)
    val pm = context.packageManager
    return stats.mapNotNull { (packageName, usage) ->
      if (packageName == context.packageName || pm.getLaunchIntentForPackage(packageName) == null) {
        return@mapNotNull null
      }
      val minutes = (usage.totalTimeInForeground / 60_000L).toInt()
      if (minutes <= 0) return@mapNotNull null
      val name = try {
        pm.getApplicationInfo(packageName, 0).loadLabel(pm).toString()
      } catch (_: PackageManager.NameNotFoundException) {
        return@mapNotNull null
      }
      UsageRow(packageName, name, minutes)
    }.sortedByDescending { it.min }
  }

  private fun resetDayStart(now: Long): Long =
    Calendar.getInstance().apply {
      timeInMillis = now
      set(Calendar.HOUR_OF_DAY, prefs.getInt("resetHour", 6))
      set(Calendar.MINUTE, prefs.getInt("resetMinute", 0))
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (timeInMillis > now) add(Calendar.DATE, -1)
    }.timeInMillis

  private fun scrollUsageKey(platform: String, now: Long): String =
    "scroll_${platform}_" + SimpleDateFormat("yyyyMMdd", Locale.US)
      .format(java.util.Date(resetDayStart(now)))

  private fun scrollStats(now: Long = System.currentTimeMillis()) =
    mapOf(
      "braveShorts" to prefs.getInt(scrollUsageKey("brave_shorts", now), 0),
      "youtube" to prefs.getInt(scrollUsageKey("youtube", now), 0),
      "instagramReels" to prefs.getInt(scrollUsageKey("instagram_reels", now), 0),
      "combined" to prefs.getInt(scrollUsageKey("combined", now), 0),
    )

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

  private fun pruneExpiredSchedules() {
    val now = System.currentTimeMillis()
    val rules = JSONObject(prefs.getString("rules", "{}") ?: "{}")
    val ruleLocks = lockMap("ruleLocks")
    val ruleKeys = rules.keys()
    val expiredRules = mutableListOf<String>()
    while (ruleKeys.hasNext()) {
      val id = ruleKeys.next()
      val rule = rules.optJSONObject(id)
      val expiresAt = rule?.optLong("expiresAt", 0L) ?: 0L
      if (rule != null && (
        (rule.optString("per") == "until" && rule.optLong("until", 0L) <= now) ||
          (rule.optString("per") != "until" && expiresAt > 0L && expiresAt <= now)
      )) expiredRules.add(id)
    }
    expiredRules.forEach { id ->
      rules.remove(id)
      ruleLocks.remove(id)
    }

    val words = (prefs.getStringSet("words", emptySet()) ?: emptySet()).toMutableSet()
    val wordUntil = JSONObject(prefs.getString("wordUntil", "{}") ?: "{}")
    val wordLocks = lockMap("wordLocks")
    words.toList().forEach { word ->
      if (wordUntil.has(word) && wordUntil.optLong(word, 0L) <= now) {
        words.remove(word)
        wordUntil.remove(word)
        wordLocks.remove(word)
      }
    }

    prefs.edit()
      .putString("rules", rules.toString())
      .putString("ruleLocks", ruleLocks.toString())
      .putStringSet("words", words)
      .putString("wordUntil", wordUntil.toString())
      .putString("wordLocks", wordLocks.toString())
      .apply()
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
      pruneExpiredSchedules()
      mapOf(
        "rules" to prefs.getString("rules", "{}"),
        "words" to (prefs.getStringSet("words", emptySet()) ?: emptySet()).toList(),
        "ruleLocks" to prefs.getString("ruleLocks", "{}"),
        "wordLocks" to prefs.getString("wordLocks", "{}"),
        "wordUntil" to prefs.getString("wordUntil", "{}"),
        "hasImage" to File(context.filesDir, "block.jpg").exists(),
        "imageUri" to File(context.filesDir, "block.jpg").takeIf { it.exists() }?.let {
          Uri.fromFile(it).toString()
        },
        "text" to prefs.getString("text", "🙏 Pause.\nRemember your goal."),
        "resetHour" to prefs.getInt("resetHour", 6),
        "resetMinute" to prefs.getInt("resetMinute", 0),
        "dailyGoalMinutes" to prefs.getInt("dailyGoalMinutes", 180),
        "theme" to prefs.getString("theme", "light"),
        "profileName" to prefs.getString("profileName", "Focus Member"),
        "focusStartHour" to prefs.getInt("focusStartHour", 21),
        "focusStartMinute" to prefs.getInt("focusStartMinute", 0),
        "focusEndHour" to prefs.getInt("focusEndHour", 23),
        "focusEndMinute" to prefs.getInt("focusEndMinute", 0),
        "strictMode" to prefs.getBoolean("strictMode", false),
        "reminders" to prefs.getBoolean("reminders", false),
        "focusSessionUntil" to prefs.getLong("focusSessionUntil", 0L),
        "focusSessionDurationSeconds" to prefs.getLong("focusSessionDurationSeconds", 0L),
        "focusSessionPaused" to prefs.getBoolean("focusSessionPaused", false),
        "focusSessionStrict" to prefs.getBoolean("focusSessionStrict", false),
        "hasFocusPin" to prefs.contains("focusPinHash"),
        "focusSessionRemainingSeconds" to if (prefs.getBoolean("focusSessionPaused", false)) {
          prefs.getLong("focusSessionRemainingSeconds", 0L)
        } else {
          ((prefs.getLong("focusSessionUntil", 0L) - System.currentTimeMillis()).coerceAtLeast(0L) / 1000L)
        },
        "remainingOverlayEnabled" to prefs.getBoolean("remainingOverlayEnabled", false),
        "shortsControlEnabled" to prefs.getBoolean("shortsControlEnabled", false),
        "shortsLimitMinutes" to prefs.getInt("shortsLimitMinutes", 10),
        "scrollTrackingEnabled" to prefs.getBoolean("scrollTrackingEnabled", false),
        "scrollOverlayEnabled" to prefs.getBoolean("scrollOverlayEnabled", false),
        "braveShortsLimit" to prefs.getInt("braveShortsLimit", 0),
        "youtubeScrollLimit" to prefs.getInt("youtubeScrollLimit", 0),
        "instagramReelsLimit" to prefs.getInt("instagramReelsLimit", 0),
        "combinedScrollLimit" to prefs.getInt("combinedScrollLimit", 0),
        "scrollStats" to scrollStats()
      )
    }
    AsyncFunction("getUsage") { back: Int ->
      usageRows(back).map { mapOf("id" to it.id, "name" to it.name, "min" to it.min) }
    }
    AsyncFunction("getDaily") {
      (6 downTo 0).map { back -> usageRows(back).sumOf { it.min } }
    }
    AsyncFunction("getDailyHistory") { startMillis: Double, days: Int ->
      require(days in 1..366) { "History range must be between 1 and 366 days." }
      val firstDay = startMillis.toLong()
      require(firstDay <= System.currentTimeMillis()) { "History cannot start in the future." }
      val dayStart = Calendar.getInstance().apply { timeInMillis = firstDay }
      (0 until days).map {
        val dayEnd = (dayStart.clone() as Calendar).apply { add(Calendar.DATE, 1) }
        val endMillis = minOf(dayEnd.timeInMillis, System.currentTimeMillis())
        val minutes = usageRowsInRange(dayStart.timeInMillis, endMillis).sumOf { row -> row.min }
        dayStart.timeInMillis = dayEnd.timeInMillis
        minutes
      }
    }
    AsyncFunction("getUsageRange") { startMillis: Double, endMillis: Double ->
      val start = startMillis.toLong()
      val end = minOf(endMillis.toLong(), System.currentTimeMillis())
      require(start < end) { "Usage range must have a start before its end." }
      usageRowsInRange(start, end).map {
        mapOf("id" to it.id, "name" to it.name, "min" to it.min)
      }
    }
    Function("getScrollStats") {
      scrollStats()
    }
    AsyncFunction("getScrollHistory") { startMillis: Double, days: Int ->
      require(days in 1..366) { "Scroll history range must be between 1 and 366 days." }
      val day = Calendar.getInstance().apply { timeInMillis = startMillis.toLong() }
      (0 until days).map {
        val now = day.timeInMillis
        val end = (day.clone() as Calendar).apply { add(Calendar.DATE, 1) }
        val statsNow = if (end.timeInMillis <= System.currentTimeMillis()) end.timeInMillis - 1 else System.currentTimeMillis()
        val stats = scrollStats(statsNow)
        day.timeInMillis = end.timeInMillis
        stats
      }
    }
    AsyncFunction("getAppIcon") { packageName: String ->
      val drawable = context.packageManager.getApplicationIcon(packageName)
      val size = (48 * context.resources.displayMetrics.density).toInt().coerceAtLeast(48)
      val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      try {
        Canvas(bitmap).also { canvas ->
          drawable.setBounds(0, 0, size, size)
          drawable.draw(canvas)
        }
        ByteArrayOutputStream().use { output ->
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
          "data:image/png;base64,${Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)}"
        }
      } finally {
        bitmap.recycle()
      }
    }
    Function("setResetTime") { hour: Int, minute: Int ->
      require(hour in 0..23 && minute in 0..59) { "Reset time must be a valid 24-hour time." }
      prefs.edit()
        .putInt("resetHour", hour)
        .putInt("resetMinute", minute)
        .apply()

      val nextReset = nextResetTime()
      val now = System.currentTimeMillis()
      val ruleLocks = lockMap("ruleLocks")
      val rules = JSONObject(prefs.getString("rules", "{}") ?: "{}")
      val ruleKeys = ruleLocks.keys()
      while (ruleKeys.hasNext()) {
        val id = ruleKeys.next()
        val rule = rules.optJSONObject(id)
        if (rule?.optString("per") != "until" &&
          rule?.optLong("expiresAt", 0L) == 0L &&
          ruleLocks.optLong(id, 0L) > now
        ) {
          ruleLocks.put(id, nextReset)
        }
      }
      val wordLocks = lockMap("wordLocks")
      val wordUntil = JSONObject(prefs.getString("wordUntil", "{}") ?: "{}")
      val wordKeys = wordLocks.keys()
      while (wordKeys.hasNext()) {
        val word = wordKeys.next()
        if (!wordUntil.has(word) && wordLocks.optLong(word, 0L) > now) {
          wordLocks.put(word, nextReset)
        }
      }
      prefs.edit()
        .putString("ruleLocks", ruleLocks.toString())
        .putString("wordLocks", wordLocks.toString())
        .apply()
      true
    }
    Function("setDailyGoal") { minutes: Int ->
      require(minutes in 15..1440) { "Daily goal must be between 15 minutes and 24 hours." }
      prefs.edit().putInt("dailyGoalMinutes", minutes).apply()
      true
    }
    Function("setTheme") { theme: String ->
      require(theme == "light" || theme == "dark") { "Theme must be light or dark." }
      prefs.edit().putString("theme", theme).apply()
      true
    }
    Function("setProfileName") { name: String ->
      val cleanName = name.trim()
      require(cleanName.isNotEmpty() && cleanName.length <= 32) { "Name must be 1 to 32 characters." }
      prefs.edit().putString("profileName", cleanName).apply()
      true
    }
    Function("setFocusSchedule") { startHour: Int, startMinute: Int, endHour: Int, endMinute: Int ->
      require(startHour in 0..23 && endHour in 0..23 && startMinute in 0..59 && endMinute in 0..59) {
        "Focus schedule must use valid 24-hour times."
      }
      prefs.edit()
        .putInt("focusStartHour", startHour)
        .putInt("focusStartMinute", startMinute)
        .putInt("focusEndHour", endHour)
        .putInt("focusEndMinute", endMinute)
        .apply()
      true
    }
    Function("hasFocusPin") {
      prefs.contains("focusPinHash") && prefs.contains("focusPinSalt")
    }
    Function("setFocusPin") { pin: String ->
      val cleanPin = pin.trim()
      require(cleanPin.length in 4..32) { "Session passphrase must be between 4 and 32 characters." }
      val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
      val hash = MessageDigest.getInstance("SHA-256")
        .digest(salt + cleanPin.toByteArray(Charsets.UTF_8))
      prefs.edit()
        .putString("focusPinSalt", Base64.encodeToString(salt, Base64.NO_WRAP))
        .putString("focusPinHash", Base64.encodeToString(hash, Base64.NO_WRAP))
        .apply()
      true
    }
    Function("verifyFocusPin") { pin: String ->
      focusPinMatches(pin.trim())
    }
    Function("clearFocusPin") {
      prefs.edit().remove("focusPinSalt").remove("focusPinHash").apply()
      true
    }
    Function("setStrictMode") { enabled: Boolean ->
      prefs.edit().putBoolean("strictMode", enabled).apply()
      true
    }
    Function("setReminders") { enabled: Boolean ->
      prefs.edit().putBoolean("reminders", enabled).apply()
      true
    }
    Function("setRemainingOverlayEnabled") { enabled: Boolean ->
      prefs.edit().putBoolean("remainingOverlayEnabled", enabled).apply()
      true
    }
    Function("setScrollTrackingEnabled") { enabled: Boolean ->
      require(!enabled || accessibilityEnabled()) {
        "Enable Focus Accessibility before tracking Shorts and Reels."
      }
      prefs.edit().putBoolean("scrollTrackingEnabled", enabled).apply()
      true
    }
    Function("setScrollOverlayEnabled") { enabled: Boolean ->
      prefs.edit().putBoolean("scrollOverlayEnabled", enabled).apply()
      true
    }
    Function("setScrollLimits") { brave: Int, youtube: Int, instagram: Int, combined: Int ->
      require(brave in 0..10000 && youtube in 0..10000 &&
        instagram in 0..10000 && combined in 0..10000) {
        "Scroll limits must be between 0 and 10000."
      }
      prefs.edit()
        .putInt("braveShortsLimit", brave)
        .putInt("youtubeScrollLimit", youtube)
        .putInt("instagramReelsLimit", instagram)
        .putInt("combinedScrollLimit", combined)
        .apply()
      true
    }
    Function("setShortsControlEnabled") { enabled: Boolean ->
      require(!enabled || accessibilityEnabled()) {
        "Enable Focus Accessibility before controlling YouTube Shorts."
      }
      prefs.edit().putBoolean("shortsControlEnabled", enabled).apply()
      true
    }
    Function("setShortsLimitMinutes") { minutes: Int ->
      require(minutes in 1..1440) { "YouTube Shorts limit must be between 1 and 1440 minutes." }
      prefs.edit().putInt("shortsLimitMinutes", minutes).apply()
      true
    }
    Function("startFocusSession") { seconds: Int ->
      require(seconds in 60..14400) { "Focus session must be between 1 minute and 4 hours." }
      require(prefs.contains("focusPinHash") && prefs.contains("focusPinSalt")) {
        "Set a session passphrase before starting a strict focus session."
      }
      require(accessibilityEnabled()) {
        "Enable Focus Accessibility before starting a strict focus session."
      }
      prefs.edit()
        .putLong("focusSessionUntil", System.currentTimeMillis() + seconds * 1000L)
        .putLong("focusSessionDurationSeconds", seconds.toLong())
        .putLong("focusSessionRemainingSeconds", 0L)
        .putBoolean("focusSessionPaused", false)
        .putBoolean("focusSessionStrict", true)
        .apply()
      true
    }
    Function("pauseFocusSession") {
      val remaining = ((prefs.getLong("focusSessionUntil", 0L) - System.currentTimeMillis())
        .coerceAtLeast(0L) / 1000L)
      prefs.edit()
        .putLong("focusSessionRemainingSeconds", remaining)
        .putBoolean("focusSessionPaused", true)
        .apply()
      true
    }
    Function("resumeFocusSession") {
      val remaining = prefs.getLong("focusSessionRemainingSeconds", 0L)
      prefs.edit()
        .putLong("focusSessionUntil", System.currentTimeMillis() + remaining * 1000L)
        .putLong("focusSessionRemainingSeconds", 0L)
        .putBoolean("focusSessionPaused", false)
        .apply()
      true
    }
    Function("endFocusSession") {
      prefs.edit()
        .putLong("focusSessionUntil", 0L)
        .putLong("focusSessionDurationSeconds", 0L)
        .putLong("focusSessionRemainingSeconds", 0L)
        .putBoolean("focusSessionPaused", false)
        .putBoolean("focusSessionStrict", false)
        .apply()
      true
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
          val rule = JSONObject(ruleJson)
          val min = rule.getInt("min")
          val period = rule.getString("per")
          require(min in 0..1440) { "App limit must be between 0 and 1440 minutes." }
          when (period) {
            "hour" -> require(min <= 60) { "Hourly app limits cannot exceed 60 minutes." }
            "day" -> Unit
            "until" -> require(rule.getLong("until") > System.currentTimeMillis()) {
              "Scheduled app blocks must end in the future."
            }
            "interval" -> {
              val intervalMinutes = rule.getInt("intervalMinutes")
              require(intervalMinutes in 60..1380 && intervalMinutes % 60 == 0) {
                "Custom app limit periods must be 1 to 23 whole hours."
              }
              require(min <= intervalMinutes) { "App limit cannot exceed its period." }
            }
            else -> throw IllegalArgumentException("Unsupported app limit period.")
          }
          val expiresAt = rule.optLong("expiresAt", 0L)
          require(expiresAt == 0L || expiresAt > System.currentTimeMillis()) {
            "App limit end date must be in the future."
          }
          rules.put(id, rule)
          locks.put(
            id,
            if (period == "until") rule.getLong("until")
            else if (expiresAt > 0L) expiresAt
            else nextResetTime()
          )
        }
        prefs.edit()
          .putString("rules", rules.toString())
          .putString("ruleLocks", locks.toString())
          .apply()
        true
      }
    }
    Function("addWord") { word: String, untilMillis: Double ->
      val until = untilMillis.toLong()
      require(until == 0L || until > System.currentTimeMillis()) {
        "Scheduled term blocks must end in the future."
      }
      val locks = lockMap("wordLocks")
      val words = (prefs.getStringSet("words", emptySet()) ?: emptySet()).toMutableSet()
      if (word in words || locks.optLong(word, 0L) > System.currentTimeMillis()) {
        false
      } else {
        words.add(word)
        val wordUntil = JSONObject(prefs.getString("wordUntil", "{}") ?: "{}")
        if (until > 0L) wordUntil.put(word, until)
        locks.put(word, if (until > 0L) until else nextResetTime())
        prefs.edit()
          .putStringSet("words", words)
          .putString("wordUntil", wordUntil.toString())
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
        val wordUntil = JSONObject(prefs.getString("wordUntil", "{}") ?: "{}")
        wordUntil.remove(word)
        prefs.edit()
          .putStringSet("words", words)
          .putString("wordUntil", wordUntil.toString())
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
    Function("setText") { text: String ->
      prefs.edit().putString("text", text).apply()
    }
    Function("hasUsage") {
      val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
      appOps.checkOpNoThrow(
        AppOpsManager.OPSTR_GET_USAGE_STATS,
        Process.myUid(),
        context.packageName
      ) == AppOpsManager.MODE_ALLOWED
    }
    Function("hasOverlay") {
      Settings.canDrawOverlays(context)
    }
    Function("openUsage") {
      context.startActivity(
        Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }
    Function("openOverlay") {
      context.startActivity(
        Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:${context.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }
    Function("isEnabled") {
      accessibilityEnabled()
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
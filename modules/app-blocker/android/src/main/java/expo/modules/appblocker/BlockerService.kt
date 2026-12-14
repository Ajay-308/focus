package expo.modules.appblocker

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.telecom.TelecomManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

class BlockerService : AccessibilityService() {
  private var lastBlock = 0L
  private val handler = Handler(Looper.getMainLooper())
  private val prefs get() = getSharedPreferences("blocker", MODE_PRIVATE)
  private val dialerPackage by lazy {
    (getSystemService(TELECOM_SERVICE) as? TelecomManager)?.defaultDialerPackage
  }
  private val homePackage by lazy {
    packageManager.resolveActivity(
      Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME),
      0
    )?.activityInfo?.packageName
  }
  private val urlBars = mapOf(
    "com.android.chrome" to "url_bar",
    "com.brave.browser" to "url_bar",
    "com.microsoft.emmx" to "url_bar",
    "com.sec.android.app.sbrowser" to "location_bar_edit_text",
    "org.mozilla.firefox" to "mozac_browser_toolbar_url_view"
  )
  private val allowedCallPackages = setOf(
    "com.android.incallui",
    "com.google.android.dialer",
    "com.samsung.android.incallui"
  )
  // Adds time to the active app every 5 seconds.
  private val tick = object : Runnable {
    override fun run() {
      val pkg = rootInActiveWindow?.packageName?.toString()
      val screenOn = (getSystemService(POWER_SERVICE) as PowerManager).isInteractive
      if (pkg != null && screenOn && shouldBlockForStrictMode(pkg)) {
        enforceStrictMode(pkg)
      } else if (pkg != null && screenOn && over(pkg, 5)) {
        block(GLOBAL_ACTION_HOME)
      }
      handler.postDelayed(this, 5000)
    }
  }

  private fun shouldBlockForStrictMode(pkg: String): Boolean {
    val strictSession = isStrictSessionActive()
    val strictMode = prefs.getBoolean("strictMode", false)
    if (!strictSession && !strictMode) return false
    if (pkg == packageName || pkg == "com.android.systemui" ||
      pkg == dialerPackage || pkg in allowedCallPackages
    ) return false
    if (strictSession) return true
    if (isAllowedDuringStrictMode(pkg)) return false

    val now = Calendar.getInstance()
    val start = prefs.getInt("focusStartHour", 21) * 60 + prefs.getInt("focusStartMinute", 0)
    val end = prefs.getInt("focusEndHour", 23) * 60 + prefs.getInt("focusEndMinute", 0)
    val current = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE)
    val scheduleActive = when {
      start == end -> false
      start < end -> current in start until end
      else -> current >= start || current < end
    }
    return scheduleActive
  }

  private fun isStrictSessionActive(): Boolean =
    prefs.getBoolean("focusSessionStrict", false) &&
      !prefs.getBoolean("focusSessionPaused", false) &&
      prefs.getLong("focusSessionUntil", 0L) > System.currentTimeMillis()

  private fun enforceStrictMode(pkg: String) {
    if (isStrictSessionActive()) {
      lastBlock = System.currentTimeMillis()
      val launchIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return
      launchIntent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
      )
      startActivity(launchIntent)
    } else {
      block(GLOBAL_ACTION_HOME)
    }
  }

  private fun isAllowedDuringStrictMode(pkg: String): Boolean {
    if (pkg == packageName ||
      pkg == "com.android.settings" ||
      pkg == "com.android.systemui" ||
      pkg == dialerPackage ||
      pkg in allowedCallPackages
    ) return true

    return pkg == homePackage
  }

  override fun onServiceConnected() { handler.removeCallbacks(tick); handler.post(tick) }
  override fun onDestroy() { handler.removeCallbacks(tick); super.onDestroy() }
  override fun onInterrupt() {}

  private fun over(pkg: String, add: Int): Boolean {
    val rule = JSONObject(prefs.getString("rules", "{}")!!).optJSONObject(pkg) ?: return false
    val now = System.currentTimeMillis()
    if (rule.optString("per") == "until") {
      return rule.optLong("until", 0L) > now
    }
    val key = when (rule.getString("per")) {
      "hour" -> "used_${pkg}_" + SimpleDateFormat("yyyyMMddHH", Locale.US)
        .format(java.util.Date(now))
      "interval" -> {
        val intervalMinutes = rule.getInt("intervalMinutes")
        val dayStart = Calendar.getInstance().apply {
          set(Calendar.HOUR_OF_DAY, prefs.getInt("resetHour", 6))
          set(Calendar.MINUTE, prefs.getInt("resetMinute", 0))
          set(Calendar.SECOND, 0)
          set(Calendar.MILLISECOND, 0)
          if (timeInMillis > now) add(Calendar.DATE, -1)
        }.timeInMillis
        val intervalMillis = intervalMinutes * 60_000L
        val bucket = (now - dayStart) / intervalMillis
        "used_${pkg}_interval_${intervalMinutes}_${dayStart}_$bucket"
      }
      else -> {
        val period = Calendar.getInstance().apply {
          set(Calendar.HOUR_OF_DAY, prefs.getInt("resetHour", 6))
          set(Calendar.MINUTE, prefs.getInt("resetMinute", 0))
          set(Calendar.SECOND, 0)
          set(Calendar.MILLISECOND, 0)
          if (timeInMillis > now) add(Calendar.DATE, -1)
        }
        "used_${pkg}_" + SimpleDateFormat("yyyyMMdd", Locale.US).format(period.time)
      }
    }
    val used = prefs.getInt(key, 0) + add
    if (add > 0) prefs.edit().putInt(key, used).apply()
    return used >= rule.getInt("min") * 60
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent) {
    val pkg = event.packageName?.toString() ?: return
    if (pkg == packageName || System.currentTimeMillis() - lastBlock < 2000) return
    val root = rootInActiveWindow ?: return
    if (root.packageName?.toString() != pkg) return
    if (shouldBlockForStrictMode(pkg)) return enforceStrictMode(pkg)
    if (over(pkg, 0)) return block(GLOBAL_ACTION_HOME)

    val barId = urlBars[pkg] ?: return
    val now = System.currentTimeMillis()
    val wordUntil = JSONObject(prefs.getString("wordUntil", "{}") ?: "{}")
    val words = prefs.getStringSet("words", emptySet())!!
      .filter { !wordUntil.has(it) || wordUntil.optLong(it, 0L) > now }
    if (words.isEmpty()) return
    val bar = root.findAccessibilityNodeInfosByViewId("$pkg:id/$barId").firstOrNull()
    if (bar?.isFocused == true) return
    val url = bar?.text?.toString()?.lowercase() ?: ""
    if (words.any { url.contains(it) }) return block(GLOBAL_ACTION_BACK)
    val patterns = words.filter { !it.contains(".") }
      .map { Regex("(?<![\\p{L}\\p{N}])" + Regex.escape(it) + "(?![\\p{L}\\p{N}])") }
    if (patterns.isNotEmpty() && pageHas(root, patterns)) block(GLOBAL_ACTION_BACK)
  }

  private fun pageHas(root: AccessibilityNodeInfo, patterns: List<Regex>): Boolean {
    val queue = ArrayDeque(listOf(root))
    var seen = 0
    while (queue.isNotEmpty() && seen++ < 400) {
      val node = queue.removeFirst()
      val text = (node.text ?: node.contentDescription)?.toString()?.lowercase()
      if (text != null && node.isVisibleToUser && patterns.any { it.containsMatchIn(text) }) return true
      for (i in 0 until node.childCount) node.getChild(i)?.let { queue.add(it) }
    }
    return false
  }

  private fun block(action: Int) {
    lastBlock = System.currentTimeMillis()
    performGlobalAction(action)
    handler.postDelayed({
      startActivity(Intent(this, BlockActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }, 400)
  }
}
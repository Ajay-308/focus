package expo.modules.appblocker

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class BlockerService : AccessibilityService() {
  private var lastBlock = 0L
  private val handler = Handler(Looper.getMainLooper())
  private val prefs get() = getSharedPreferences("blocker", MODE_PRIVATE)
  private val urlBars = mapOf(
    "com.android.chrome" to "url_bar",
    "com.brave.browser" to "url_bar",
    "com.microsoft.emmx" to "url_bar",
    "com.sec.android.app.sbrowser" to "location_bar_edit_text",
    "org.mozilla.firefox" to "mozac_browser_toolbar_url_view"
  )
  // Adds time to the active app every 5 seconds.
  private val tick = object : Runnable {
    override fun run() {
      val pkg = rootInActiveWindow?.packageName?.toString()
      val screenOn = (getSystemService(POWER_SERVICE) as PowerManager).isInteractive
      if (pkg != null && screenOn && over(pkg, 5)) block(GLOBAL_ACTION_HOME)
      handler.postDelayed(this, 5000)
    }
  }

  override fun onServiceConnected() { handler.removeCallbacks(tick); handler.post(tick) }
  override fun onDestroy() { handler.removeCallbacks(tick); super.onDestroy() }
  override fun onInterrupt() {}

  private fun over(pkg: String, add: Int): Boolean {
    val rule = JSONObject(prefs.getString("rules", "{}")!!).optJSONObject(pkg) ?: return false
    val hourly = rule.getString("per") == "hour"
    // The day starts at 6:00 AM.
    val time = System.currentTimeMillis() - if (hourly) 0L else 6 * 3600_000L
    val key = "used_${pkg}_" + SimpleDateFormat(if (hourly) "yyyyMMddHH" else "yyyyMMdd", Locale.US).format(Date(time))
    val used = prefs.getInt(key, 0) + add
    if (add > 0) prefs.edit().putInt(key, used).apply()
    return used >= rule.getInt("min") * 60
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent) {
    val pkg = event.packageName?.toString() ?: return
    if (pkg == packageName || System.currentTimeMillis() - lastBlock < 2000) return
    val root = rootInActiveWindow ?: return
    if (root.packageName?.toString() != pkg) return
    if (over(pkg, 0)) return block(GLOBAL_ACTION_HOME)

    val barId = urlBars[pkg] ?: return
    val words = prefs.getStringSet("words", emptySet())!!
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
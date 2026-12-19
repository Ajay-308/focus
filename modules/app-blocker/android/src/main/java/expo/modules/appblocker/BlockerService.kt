package expo.modules.appblocker

import android.accessibilityservice.AccessibilityService
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.telecom.TelecomManager
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

class BlockerService : AccessibilityService() {
  private var lastBlock = 0L
  private var remainingView: TextView? = null
  private var overlayPackage: String? = null
  private var overlayRemainingSeconds = 0
  private var overlayUpdatedAt = 0L
  private var overlayParams: WindowManager.LayoutParams? = null
  private var overlayDragOffsets: FloatArray? = null
  private var lastScrollPackage: String? = null
  private var lastScrollAt = 0L
  private var overlayCountText: String? = null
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
      val root = rootInActiveWindow
      val pkg = root?.packageName?.toString()
      val screenOn = (getSystemService(POWER_SERVICE) as PowerManager).isInteractive
      if (pkg == null || !screenOn) {
        updateRemainingOverlay(null, null)
      } else if (shouldBlockForStrictMode(pkg)) {
        updateRemainingOverlay(null, null)
        enforceStrictMode(pkg)
      } else if (over(pkg, 5)) {
        updateRemainingOverlay(null, null)
        block(GLOBAL_ACTION_HOME)
      } else if (
        prefs.getBoolean("shortsControlEnabled", false) &&
        pkg == "com.brave.browser" &&
        root != null &&
        isYoutubeShortsPage(root)
      ) {
        val key = shortsUsageKey(System.currentTimeMillis())
        val used = prefs.getInt(key, 0) + 5
        prefs.edit().putInt(key, used).apply()
        val remaining = shortsLimitSeconds() - used
        if (remaining <= 0) {
          updateRemainingOverlay(null, null)
          block(GLOBAL_ACTION_HOME)
        } else {
          updateRemainingOverlay(pkg, remaining)
        }
      } else if (prefs.getBoolean("scrollTrackingEnabled", false) && root != null) {
        val stats = scrollStatsForOverlay(pkg, root)
        if (stats != null) {
          updateRemainingScrollOverlay(pkg, stats.first, stats.second)
          if (stats.second > 0 && stats.first >= stats.second) {
            block(GLOBAL_ACTION_HOME)
          }
        } else {
          val remaining = remainingForApp(pkg)
          updateRemainingOverlay(pkg, remaining)
        }
      } else {
        val remaining = remainingForApp(pkg)
        updateRemainingOverlay(pkg, remaining)
      }
      handler.postDelayed(this, 5000)
    }
  }

  private val overlayCountdown = object : Runnable {
    override fun run() {
      val view = remainingView ?: return
      val elapsed = ((SystemClock.elapsedRealtime() - overlayUpdatedAt) / 1000L).toInt()
      val remaining = (overlayRemainingSeconds - elapsed).coerceAtLeast(0)
      overlayCountText?.let { view.text = it } ?: run { view.text = formatClock(remaining) }
      if (overlayCountText == null && remaining == 0) {
        val activePackage = overlayPackage
        updateRemainingOverlay(null, null)
        if (activePackage != null && rootInActiveWindow?.packageName?.toString() == activePackage) {
          block(GLOBAL_ACTION_HOME)
        }
      } else {
        handler.postDelayed(this, 1000)
      }
    }
  }

  private fun updateRemainingOverlay(pkg: String?, seconds: Int?) {
    overlayCountText = null
    if (
      pkg == null ||
      seconds == null ||
      (
        !prefs.getBoolean("remainingOverlayEnabled", false) &&
        !prefs.getBoolean("scrollOverlayEnabled", false)
      ) ||
      !Settings.canDrawOverlays(this)
    ) {
      handler.removeCallbacks(overlayCountdown)
      remainingView?.let { view ->
        try {
          (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(view)
        } catch (error: IllegalArgumentException) {
          Log.w("FocusBlocker", "Could not remove the remaining-time overlay.", error)
        }
      }
      remainingView = null
      overlayPackage = null
      overlayParams = null
      overlayDragOffsets = null
      return
    }

    val manager = getSystemService(WINDOW_SERVICE) as WindowManager
    val density = resources.displayMetrics.density
    val view = remainingView ?: TextView(this).apply {
      setTextColor(Color.WHITE)
      textSize = 9f
      typeface = android.graphics.Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      minWidth = (48 * density).toInt()
      minHeight = (48 * density).toInt()
      setPadding((2 * density).toInt(), 0, (2 * density).toInt(), 0)
      background = GradientDrawable().apply {
        setColor(0xE6252D61.toInt())
        shape = GradientDrawable.OVAL
      }
      elevation = 6 * density
      setOnTouchListener { _, event ->
        val manager = getSystemService(WINDOW_SERVICE) as WindowManager
        val params = overlayParams ?: return@setOnTouchListener false
        when (event.actionMasked) {
          MotionEvent.ACTION_DOWN -> {
            overlayDragOffsets = floatArrayOf(
              event.rawX - params.x,
              event.rawY - params.y,
            )
            true
          }
          MotionEvent.ACTION_MOVE -> {
            val offsets = overlayDragOffsets ?: return@setOnTouchListener false
            val size = (48 * density).toInt()
            val maxX = resources.displayMetrics.widthPixels - size
            val maxY = resources.displayMetrics.heightPixels - size
            params.x = (event.rawX - offsets[0]).toInt().coerceIn(0, maxX)
            params.y = (event.rawY - offsets[1]).toInt().coerceIn(0, maxY)
            try {
              manager.updateViewLayout(this, params)
            } catch (error: IllegalArgumentException) {
              Log.w("FocusBlocker", "Could not move the remaining-time overlay.", error)
            }
            true
          }
          MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
            prefs.edit()
              .putInt("remainingOverlayX", params.x)
              .putInt("remainingOverlayY", params.y)
              .apply()
            overlayDragOffsets = null
            true
          }
          else -> false
        }
      }
    }.also { remainingView = it }
    overlayPackage = pkg
    overlayRemainingSeconds = seconds.coerceAtLeast(0)
    overlayUpdatedAt = SystemClock.elapsedRealtime()
    view.text = formatClock(overlayRemainingSeconds)

    if (!view.isAttachedToWindow) {
      val size = (48 * density).toInt()
      val savedX = prefs.getInt("remainingOverlayX", -1)
      val defaultX = (resources.displayMetrics.widthPixels - size) / 2
      val savedY = prefs.getInt("remainingOverlayY", (36 * density).toInt())
      val params = WindowManager.LayoutParams(
        size,
        size,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT
      ).apply {
        gravity = Gravity.TOP or Gravity.LEFT
        x = if (savedX >= 0) savedX else defaultX
        y = savedY
      }
      overlayParams = params
      try {
        manager.addView(view, params)
      } catch (error: SecurityException) {
        Log.w("FocusBlocker", "Overlay permission was revoked while showing remaining time.", error)
        remainingView = null
      }
    }
    handler.removeCallbacks(overlayCountdown)
    handler.postDelayed(overlayCountdown, 1000)
  }

  private fun formatClock(seconds: Int): String =
    String.format(Locale.US, "%d:%02d", seconds / 60, seconds % 60)

  private fun scrollStatsForOverlay(pkg: String, root: AccessibilityNodeInfo): Pair<Int, Int>? {
    val now = System.currentTimeMillis()
    val limit: Int
    val used: Int
    when (pkg) {
      "com.brave.browser" -> {
        if (!isYoutubeShortsPage(root)) return null
        used = prefs.getInt(scrollUsageKey("brave_shorts", now), 0)
        limit = prefs.getInt("braveShortsLimit", 200)
      }
      "com.google.android.youtube" -> {
        used = prefs.getInt(scrollUsageKey("youtube", now), 0)
        limit = prefs.getInt("youtubeScrollLimit", 200)
      }
      "com.instagram.android" -> {
        if (!isInstagramReelsPage(root)) return null
        used = prefs.getInt(scrollUsageKey("instagram_reels", now), 0)
        limit = prefs.getInt("instagramReelsLimit", 100)
      }
      else -> return null
    }
    val combinedLimit = prefs.getInt("combinedScrollLimit", 0)
    val combinedUsed = prefs.getInt(scrollUsageKey("combined", now), 0)
    val effectiveUsed = if (combinedLimit > 0) combinedUsed else used
    val effectiveLimit = if (combinedLimit > 0) combinedLimit else limit
    return Pair(effectiveUsed, effectiveLimit)
  }

  private fun updateRemainingScrollOverlay(pkg: String, used: Int, limit: Int) {
    if (!prefs.getBoolean("scrollOverlayEnabled", false) || !Settings.canDrawOverlays(this)) {
      updateRemainingOverlay(null, null)
      return
    }
    val remaining = (limit - used).coerceAtLeast(0)
    updateRemainingOverlay(pkg, remaining)
    overlayCountText = if (limit > 0) "$used/$limit" else "$used"
    remainingView?.text = overlayCountText
  }

  private fun scrollUsageKey(platform: String, now: Long): String =
    "scroll_${platform}_" + SimpleDateFormat("yyyyMMdd", Locale.US)
      .format(java.util.Date(resetDayStart(now)))

  private fun incrementScrollCount(pkg: String, root: AccessibilityNodeInfo) {
    if (!prefs.getBoolean("scrollTrackingEnabled", false)) return
    val now = System.currentTimeMillis()
    if (pkg == lastScrollPackage && now - lastScrollAt < 700) return
    val platform = when (pkg) {
      "com.brave.browser" -> if (isYoutubeShortsPage(root)) "brave_shorts" else null
      "com.google.android.youtube" -> "youtube"
      "com.instagram.android" -> if (isInstagramReelsPage(root)) "instagram_reels" else null
      else -> null
    } ?: return
    lastScrollPackage = pkg
    lastScrollAt = now

    val key = scrollUsageKey(platform, now)
    val used = prefs.getInt(key, 0) + 1
    prefs.edit().putInt(key, used).apply()

    val combinedKey = scrollUsageKey("combined", now)
    val combinedUsed = prefs.getInt(combinedKey, 0) + 1
    prefs.edit().putInt(combinedKey, combinedUsed).apply()

    val platformLimit = when (platform) {
      "brave_shorts" -> prefs.getInt("braveShortsLimit", 200)
      "youtube" -> prefs.getInt("youtubeScrollLimit", 200)
      "instagram_reels" -> prefs.getInt("instagramReelsLimit", 100)
      else -> 0
    }
    val combinedLimit = prefs.getInt("combinedScrollLimit", 0)
    if (
      (platformLimit > 0 && used >= platformLimit) ||
      (combinedLimit > 0 && combinedUsed >= combinedLimit)
    ) {
      block(GLOBAL_ACTION_HOME)
    }
  }

  private fun isInstagramReelsPage(root: AccessibilityNodeInfo): Boolean {
    val texts = mutableListOf<String>()
    val viewIds = mutableListOf<String>()
    val queue = ArrayDeque(listOf(root))
    var seen = 0
    while (queue.isNotEmpty() && seen++ < 300) {
      val node = queue.removeFirst()
      node.text?.toString()?.lowercase()?.let(texts::add)
      node.contentDescription?.toString()?.lowercase()?.let(texts::add)
      node.viewIdResourceName?.toString()?.lowercase()?.let(viewIds::add)
      for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
    }
    return viewIds.any { it.contains("reel") } ||
      texts.any { it == "reels" || it.contains(" reel") || it.endsWith("reels") }
  }

  private fun remainingForApp(pkg: String): Int? {
    val rule = JSONObject(prefs.getString("rules", "{}") ?: "{}").optJSONObject(pkg)
      ?: return null
    val now = System.currentTimeMillis()
    val expiresAt = rule.optLong("expiresAt", 0L)
    if (expiresAt > 0L && expiresAt <= now) return null
    val key = usageKey(pkg, rule, now) ?: return null
    return (rule.optInt("min", 0) * 60 - prefs.getInt(key, 0)).coerceAtLeast(0)
  }

  private fun usageKey(pkg: String, rule: JSONObject, now: Long): String? =
    when (rule.optString("per")) {
      "hour" -> "used_${pkg}_" + SimpleDateFormat("yyyyMMddHH", Locale.US)
        .format(java.util.Date(now))
      "interval" -> {
        val intervalMinutes = rule.getInt("intervalMinutes")
        val dayStart = resetDayStart(now)
        val intervalMillis = intervalMinutes * 60_000L
        val bucket = (now - dayStart) / intervalMillis
        "used_${pkg}_interval_${intervalMinutes}_${dayStart}_$bucket"
      }
      "day" -> "used_${pkg}_" + SimpleDateFormat("yyyyMMdd", Locale.US)
        .format(java.util.Date(resetDayStart(now)))
      else -> null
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

  private fun shortsLimitSeconds(): Int = prefs.getInt("shortsLimitMinutes", 10) * 60

  private fun shortsUsageKey(now: Long): String =
    "shortsUsed_" + SimpleDateFormat("yyyyMMdd", Locale.US)
      .format(java.util.Date(resetDayStart(now)))

  private fun isYoutubeShortsPage(root: AccessibilityNodeInfo): Boolean {
    val texts = mutableListOf<String>()
    val queue = ArrayDeque(listOf(root))
    var seen = 0
    while (queue.isNotEmpty() && seen++ < 400) {
      val node = queue.removeFirst()
      node.text?.toString()?.lowercase()?.let(texts::add)
      node.contentDescription?.toString()?.lowercase()?.let(texts::add)
      for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
    }
    if (texts.any { it.contains("youtube.com/shorts/") }) return true

    val hasShortsLabel = texts.any { it == "shorts" || it.contains("shorts feed") }
    val controlSignals = listOf("like video", "comments", "share")
      .count { signal -> texts.any { it.contains(signal) } }
    return hasShortsLabel && controlSignals >= 2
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
  override fun onDestroy() {
    handler.removeCallbacks(tick)
    updateRemainingOverlay(null, null)
    super.onDestroy()
  }
  override fun onInterrupt() {}

  private fun over(pkg: String, add: Int): Boolean {
    val rule = JSONObject(prefs.getString("rules", "{}")!!).optJSONObject(pkg) ?: return false
    val now = System.currentTimeMillis()
    val expiresAt = rule.optLong("expiresAt", 0L)
    if (expiresAt > 0L && expiresAt <= now) return false
    if (rule.optString("per") == "until") {
      return rule.optLong("until", 0L) > now
    }
    val key = usageKey(pkg, rule, now) ?: return false
    val used = prefs.getInt(key, 0) + add
    if (add > 0) prefs.edit().putInt(key, used).apply()
    return used >= rule.getInt("min") * 60
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent) {
    val pkg = event.packageName?.toString() ?: return
    if (pkg == packageName || System.currentTimeMillis() - lastBlock < 2000) return
    val root = rootInActiveWindow ?: return
    if (root.packageName?.toString() != pkg) return
    if (
      event.eventType == AccessibilityEvent.TYPE_VIEW_SCROLLED &&
      prefs.getBoolean("scrollTrackingEnabled", false)
    ) {
      incrementScrollCount(pkg, root)
    }
    if (shouldBlockForStrictMode(pkg)) return enforceStrictMode(pkg)
    if (over(pkg, 0)) return block(GLOBAL_ACTION_HOME)
    if (
      prefs.getBoolean("shortsControlEnabled", false) &&
      pkg == "com.brave.browser" &&
      isYoutubeShortsPage(root) &&
      prefs.getInt(shortsUsageKey(System.currentTimeMillis()), 0) >= shortsLimitSeconds()
    ) return block(GLOBAL_ACTION_HOME)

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
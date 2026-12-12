package expo.modules.appblocker

import android.app.Activity
import android.app.admin.DeviceAdminReceiver
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.widget.*
import java.io.File

class AdminReceiver : DeviceAdminReceiver()

class BlockActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val screen = FrameLayout(this)
    screen.setBackgroundColor(Color.parseColor("#24305E"))
    val file = File(filesDir, "block.jpg")
    if (file.exists()) {
      screen.addView(ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        setImageBitmap(BitmapFactory.decodeFile(file.path))
      }, FrameLayout.LayoutParams(-1, -1))
    }
    screen.addView(TextView(this).apply {
      text = getSharedPreferences("blocker", MODE_PRIVATE)
        .getString("text", "🙏 Pause.\nRemember your goal.") ?: ""
      textSize = 28f
      setTextColor(Color.WHITE)
      setShadowLayer(12f, 0f, 2f, Color.BLACK)
      gravity = Gravity.CENTER
    }, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
    val density = resources.displayMetrics.density
    screen.addView(Button(this).apply {
      text = "Got it"
      isAllCaps = false
      textSize = 16f
      setTextColor(Color.parseColor("#24305E"))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F2A007"))
        cornerRadius = 16f * density
      }
      setPadding((32 * density).toInt(), (14 * density).toInt(), (32 * density).toInt(), (14 * density).toInt())
      minHeight = (52 * density).toInt()
      elevation = 6f * density
      setOnClickListener { finish() }
    }, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
      bottomMargin = (72 * density).toInt()
    })
    setContentView(screen)
  }
}
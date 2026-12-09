package com.xerpium.sawit.face

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import android.os.SystemClock
import androidx.exifinterface.media.ExifInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.FloatBuffer
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Wajah di HP tanpa internet: deteksi + titik wajah dari Google ML Kit, lalu data wajah (vektor 128) dari
 * model SFace (OpenCV Zoo, Apache 2.0) yang dijalankan ONNX Runtime. Semua proses berjalan di satu thread
 * latar supaya UI tidak macet dan sesi model tidak dipakai bersamaan.
 */
class XsmFaceModule : Module() {
  private val worker = Executors.newSingleThreadExecutor()
  private var detector: FaceDetector? = null
  private var session: OrtSession? = null

  override fun definition() = ModuleDefinition {
    Name("XsmFace")

    Function("modelInfo") {
      mapOf("version" to MODEL_VERSION, "embeddingSize" to EMBEDDING_SIZE, "available" to modelAvailable())
    }

    AsyncFunction("analyze") { uri: String, withEmbedding: Boolean, promise: Promise ->
      worker.execute {
        try {
          promise.resolve(analyze(uri, withEmbedding))
        } catch (e: Throwable) {
          promise.reject("ERR_XSM_FACE", e.message ?: e.javaClass.simpleName, e)
        }
      }
    }

    OnDestroy {
      worker.shutdown()
      detector?.close()
      session?.close()
    }
  }

  // ------------------------------------------------------------------ analisis
  private fun analyze(uri: String, withEmbedding: Boolean): Map<String, Any?> {
    val bitmap = loadUpright(uri)
    try {
      val detectStart = SystemClock.elapsedRealtime()
      val faces = Tasks.await(detector().process(InputImage.fromBitmap(bitmap, 0)))
      val detectMs = SystemClock.elapsedRealtime() - detectStart

      val chosen = faces.withIndex()
        .filter { (_, f) -> alignmentPoints(f) != null }
        .maxByOrNull { (_, f) -> f.boundingBox.width() * f.boundingBox.height() }
      var embedding: List<Double>? = null
      var embedMs = 0L
      if (withEmbedding && chosen != null && modelAvailable()) {
        val embedStart = SystemClock.elapsedRealtime()
        embedding = embed(bitmap, alignmentPoints(chosen.value)!!)
        embedMs = SystemClock.elapsedRealtime() - embedStart
      }
      return mapOf(
        "imageWidth" to bitmap.width,
        "imageHeight" to bitmap.height,
        "faces" to faces.map { faceInfo(bitmap, it) },
        "embeddedFace" to (if (embedding != null) chosen!!.index else -1),
        "embedding" to embedding,
        "detectMs" to detectMs,
        "embedMs" to embedMs,
      )
    } finally {
      bitmap.recycle()
    }
  }

  private fun detector(): FaceDetector {
    detector?.let { return it }
    val options = FaceDetectorOptions.Builder()
      .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
      .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
      .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
      .setMinFaceSize(0.1f)
      .build()
    return FaceDetection.getClient(options).also { detector = it }
  }

  /** Foto dari file, diperkecil (sisi terpanjang ≤ MAX_EDGE) dan diputar tegak sesuai EXIF. */
  private fun loadUpright(uri: String): Bitmap {
    val path = Uri.parse(uri).path ?: uri
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_EDGE) sample *= 2
    val decoded = BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw IllegalArgumentException("Foto tidak bisa dibaca: $uri")
    val degrees = when (ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> 0f
    }
    if (degrees == 0f) return decoded
    val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(degrees) }, true)
    decoded.recycle()
    return rotated
  }

  private fun point(face: Face, type: Int): Map<String, Double>? =
    face.getLandmark(type)?.position?.let { mapOf("x" to it.x.toDouble(), "y" to it.y.toDouble()) }

  private fun faceInfo(bitmap: Bitmap, face: Face): Map<String, Any?> {
    val box = face.boundingBox
    val (brightness, sharpness) = faceStats(bitmap, box.left, box.top, box.width(), box.height())
    return mapOf(
      "left" to box.left,
      "top" to box.top,
      "width" to box.width(),
      "height" to box.height(),
      "yaw" to face.headEulerAngleY.toDouble(),
      "pitch" to face.headEulerAngleX.toDouble(),
      "roll" to face.headEulerAngleZ.toDouble(),
      "leftEyeOpen" to (face.leftEyeOpenProbability ?: -1f).toDouble(),
      "rightEyeOpen" to (face.rightEyeOpenProbability ?: -1f).toDouble(),
      "leftEye" to point(face, FaceLandmark.LEFT_EYE),
      "rightEye" to point(face, FaceLandmark.RIGHT_EYE),
      "noseBase" to point(face, FaceLandmark.NOSE_BASE),
      "mouthLeft" to point(face, FaceLandmark.MOUTH_LEFT),
      "mouthRight" to point(face, FaceLandmark.MOUTH_RIGHT),
      "brightness" to brightness,
      "sharpness" to sharpness,
    )
  }

  /** Kecerahan rata-rata dan variansi Laplacian (ketajaman) area wajah, dihitung pada skala abu-abu. */
  private fun faceStats(bitmap: Bitmap, left: Int, top: Int, width: Int, height: Int): Pair<Double, Double> {
    val x0 = left.coerceIn(0, bitmap.width - 1)
    val y0 = top.coerceIn(0, bitmap.height - 1)
    val w = min(width, bitmap.width - x0)
    val h = min(height, bitmap.height - y0)
    if (w < 3 || h < 3) return Pair(0.0, 0.0)
    val pixels = IntArray(w * h)
    bitmap.getPixels(pixels, 0, w, x0, y0, w, h)
    val gray = DoubleArray(pixels.size) { i ->
      val c = pixels[i]
      0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)
    }
    var sum = 0.0
    var lapSum = 0.0
    var lapSq = 0.0
    var n = 0
    for (y in 1 until h - 1) {
      for (x in 1 until w - 1) {
        val i = y * w + x
        val lap = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i]
        lapSum += lap
        lapSq += lap * lap
        n++
      }
    }
    for (g in gray) sum += g
    val mean = lapSum / n
    return Pair(sum / gray.size, lapSq / n - mean * mean)
  }

  // ------------------------------------------------------------------ data wajah
  /**
   * Titik untuk meluruskan wajah, urut seperti template SFace: mata kiri-gambar, mata kanan-gambar,
   * sudut mulut kiri-gambar, sudut mulut kanan-gambar. Diurutkan menurut posisi x agar tidak bergantung
   * pada sisi kiri/kanan subjek (kamera belakang tidak dicerminkan). Hidung tidak dipakai karena ML Kit
   * memberi pangkal hidung, bukan ujung hidung seperti template.
   */
  private fun alignmentPoints(face: Face): List<FloatArray>? {
    val eyes = listOfNotNull(face.getLandmark(FaceLandmark.LEFT_EYE), face.getLandmark(FaceLandmark.RIGHT_EYE))
    val mouth = listOfNotNull(face.getLandmark(FaceLandmark.MOUTH_LEFT), face.getLandmark(FaceLandmark.MOUTH_RIGHT))
    if (eyes.size < 2 || mouth.size < 2) return null
    return (eyes.sortedBy { it.position.x } + mouth.sortedBy { it.position.x })
      .map { floatArrayOf(it.position.x, it.position.y) }
  }

  private fun embed(bitmap: Bitmap, points: List<FloatArray>): List<Double> {
    val aligned = align(bitmap, points)
    try {
      val pixels = IntArray(INPUT_SIZE * INPUT_SIZE)
      aligned.getPixels(pixels, 0, INPUT_SIZE, 0, 0, INPUT_SIZE, INPUT_SIZE)
      // SFace (OpenCV FaceRecognizerSF): NCHW, RGB, nilai piksel 0–255 tanpa normalisasi.
      val plane = INPUT_SIZE * INPUT_SIZE
      val input = FloatBuffer.allocate(3 * plane)
      for (i in 0 until plane) {
        val c = pixels[i]
        input.put(i, Color.red(c).toFloat())
        input.put(plane + i, Color.green(c).toFloat())
        input.put(2 * plane + i, Color.blue(c).toFloat())
      }
      val env = OrtEnvironment.getEnvironment()
      OnnxTensor.createTensor(env, input, longArrayOf(1, 3, INPUT_SIZE.toLong(), INPUT_SIZE.toLong())).use { tensor ->
        session().run(mapOf(session().inputNames.first() to tensor)).use { result ->
          @Suppress("UNCHECKED_CAST")
          val output = (result[0].value as Array<FloatArray>)[0]
          return output.map { it.toDouble() }
        }
      }
    } finally {
      aligned.recycle()
    }
  }

  /** Transformasi kemiripan (skala, putar, geser) kuadrat terkecil dari titik wajah ke template 112×112. */
  private fun align(bitmap: Bitmap, src: List<FloatArray>): Bitmap {
    val dst = TEMPLATE
    val n = src.size
    val msx = src.sumOf { it[0].toDouble() } / n
    val msy = src.sumOf { it[1].toDouble() } / n
    val mdx = dst.sumOf { it[0].toDouble() } / n
    val mdy = dst.sumOf { it[1].toDouble() } / n
    var numA = 0.0
    var numB = 0.0
    var den = 0.0
    for (i in 0 until n) {
      val sx = src[i][0] - msx
      val sy = src[i][1] - msy
      val dx = dst[i][0] - mdx
      val dy = dst[i][1] - mdy
      numA += sx * dx + sy * dy
      numB += sx * dy - sy * dx
      den += sx * sx + sy * sy
    }
    val a = numA / den
    val b = numB / den
    val tx = mdx - (a * msx - b * msy)
    val ty = mdy - (b * msx + a * msy)
    val matrix = Matrix().apply {
      setValues(floatArrayOf(a.toFloat(), (-b).toFloat(), tx.toFloat(), b.toFloat(), a.toFloat(), ty.toFloat(), 0f, 0f, 1f))
    }
    val out = Bitmap.createBitmap(INPUT_SIZE, INPUT_SIZE, Bitmap.Config.ARGB_8888)
    Canvas(out).drawBitmap(bitmap, matrix, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
    return out
  }

  private fun modelAvailable(): Boolean =
    try {
      appContext.reactContext?.assets?.open(MODEL_ASSET)?.close() != null
    } catch (e: Exception) {
      false
    }

  private fun session(): OrtSession {
    session?.let { return it }
    val assets = appContext.reactContext?.assets ?: throw IllegalStateException("Konteks aplikasi tidak tersedia")
    val bytes = assets.open(MODEL_ASSET).use { it.readBytes() }
    val options = OrtSession.SessionOptions().apply { setIntraOpNumThreads(2) }
    return OrtEnvironment.getEnvironment().createSession(bytes, options).also { session = it }
  }

  companion object {
    /** Kode versi model; harus sama dengan kode di master Model Pengenal Wajah (ERP). */
    const val MODEL_VERSION = "sface-2021dec-int8"
    const val MODEL_ASSET = "sface_2021dec_int8.onnx"
    const val EMBEDDING_SIZE = 128
    const val INPUT_SIZE = 112
    const val MAX_EDGE = 1280

    /** Posisi mata dan sudut mulut pada wajah 112×112 (template ArcFace/SFace, tanpa hidung). */
    private val TEMPLATE = listOf(
      floatArrayOf(38.2946f, 51.6963f),
      floatArrayOf(73.5318f, 51.5014f),
      floatArrayOf(41.5493f, 92.3655f),
      floatArrayOf(70.7299f, 92.2041f),
    )
  }
}

package dev.pitter.fold

import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class FoldModule : Module() {
  private var observing = false
  private var job: Job? = null

  private fun watch() {
    job?.cancel()
    if (!observing) return
    val activity = appContext.currentActivity ?: return
    job = CoroutineScope(Dispatchers.Main.immediate).launch {
      try {
        WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { layout ->
          val feature = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
          val hinge = feature?.let {
            val density = activity.resources.displayMetrics.density
            mapOf(
              "x" to it.bounds.left / density,
              "y" to it.bounds.top / density,
              "width" to it.bounds.width() / density,
              "height" to it.bounds.height() / density,
              "vertical" to (it.orientation == FoldingFeature.Orientation.VERTICAL),
              "halfOpened" to (it.state == FoldingFeature.State.HALF_OPENED),
              "separating" to it.isSeparating
            )
          }
          sendEvent("change", mapOf("hinge" to hinge))
        }
      } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
      } catch (_: Exception) {
        sendEvent("change", mapOf("hinge" to null))
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PitterFold")
    Events("change")
    OnStartObserving {
      observing = true
      watch()
    }
    OnStopObserving {
      observing = false
      job?.cancel()
    }
    OnActivityEntersForeground { watch() }
    OnActivityEntersBackground { job?.cancel() }
    OnDestroy { job?.cancel() }
  }
}

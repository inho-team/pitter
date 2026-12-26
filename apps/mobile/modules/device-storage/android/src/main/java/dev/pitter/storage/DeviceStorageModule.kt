package dev.pitter.storage

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class DeviceStorageModule : Module() {
  private val allowed = Regex("""prefs\.json(\.damaged)?|drafts\.json|edits/[a-f0-9]+-[0-9]+\.json""")

  override fun definition() = ModuleDefinition {
    Name("DeviceStorage")

    Function("readPrefs") {
      val file = File(appContext.persistentFilesDirectory, "prefs.json")
      try {
        Os.stat(file.path)
        file.readText()
      } catch (error: ErrnoException) {
        if (error.errno != OsConstants.ENOENT) throw error
        null
      }
    }

    Function("write") { name: String, text: String ->
      require(allowed.matches(name))
      val file = File(appContext.persistentFilesDirectory, name)
      val tmp = File.createTempFile(file.name, ".tmp", file.parentFile)
      try {
        tmp.writeText(text)
        Os.rename(tmp.path, file.path)
      } finally {
        tmp.delete()
      }
    }
  }
}

package dev.pitter.storage

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class DeviceStorageModule : Module() {
  private val allowed = Regex("""prefs\.json(\.damaged)?|drafts\.json|edits/[a-f0-9]+-[0-9]+\.json""")

  override fun definition() = ModuleDefinition {
    Name("DeviceStorage")

    Function("seal") { scope: String, label: String, bytes: ByteArray ->
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key(scope))
      cipher.updateAAD(label.toByteArray())
      require(cipher.iv.size == 12)
      cipher.iv + cipher.doFinal(bytes)
    }

    Function("unseal") { scope: String, label: String, bytes: ByteArray ->
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key(scope), GCMParameterSpec(128, bytes, 0, 12))
      cipher.updateAAD(label.toByteArray())
      cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    Function("writeOutbox") { bytes: ByteArray ->
      atomic(File(appContext.persistentFilesDirectory, "outbox/index"), bytes)
    }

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
      atomic(file, text.toByteArray())
    }
  }

  private fun key(scope: String) =
    SecretKeySpec(MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()), "AES")

  private fun atomic(file: File, bytes: ByteArray) {
    val tmp = File.createTempFile(file.name, ".tmp", file.parentFile)
    try {
      tmp.writeBytes(bytes)
      Os.rename(tmp.path, file.path)
    } finally {
      tmp.delete()
    }
  }
}

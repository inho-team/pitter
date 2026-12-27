package dev.pitter.storage

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.UUID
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

    Function("proofKey") {
      val point = (signingKey().certificate.publicKey as ECPublicKey).w
      listOf(encode(field(point.affineX.toByteArray())), encode(field(point.affineY.toByteArray())), UUID.randomUUID().toString())
    }

    Function("proofSign") { message: String ->
      val der = Signature.getInstance("SHA256withECDSA").run {
        initSign(signingKey().privateKey)
        update(message.toByteArray())
        sign()
      }
      // AndroidKeyStore returns a DER sequence of two positive integers. JWS uses fixed-width R || S.
      require(der[0].toInt() == 48 && der[1].toInt() == der.size - 2)
      var offset = 2
      fun integer(): ByteArray {
        require(der[offset++].toInt() == 2)
        val size = der[offset++].toInt()
        require(size in 1..33 && offset + size <= der.size)
        offset += size
        return field(der.copyOfRange(offset - size, offset))
      }
      encode(integer() + integer())
    }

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

  private fun encode(bytes: ByteArray) =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

  private fun field(value: ByteArray) = (ByteArray(32) + value).copyOfRange(value.size, value.size + 32)

  private fun signingKey(): KeyStore.PrivateKeyEntry {
    val alias = "dev.pitter.proof"
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    if (!store.containsAlias(alias)) {
      val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256).build()
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
        initialize(spec)
        generateKeyPair()
      }
    }
    return store.getEntry(alias, null) as KeyStore.PrivateKeyEntry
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

// Compile together with ios/ProofKeys.swift. All storage and hardware are simulated.
import CryptoKit
import Foundation

func fails<T>(_ operation: () throws -> T) {
  do {
    _ = try operation()
    fatalError("Expected a failure")
  } catch {}
}

let original = P256.Signing.PrivateKey()
let replacement = ProofSigner(legacy: P256.Signing.PrivateKey())
let handle = Data([1, 2, 3])
var storage = ["P-256": original.rawRepresentation]
var keys = ProofKeys(
  available: { true },
  read: { storage[$0] },
  add: { account, bytes in
    precondition(storage[account] == nil && bytes == handle)
    storage[account] = bytes
  },
  create: { (replacement.id, handle) },
  open: { bytes in
    guard bytes == handle else { throw ProofKeys.Failure.unreadable }
    return replacement
  }
)
var faulty = keys
faulty.available = { false }
fails { try faulty.prepare() }
fails { try faulty.enclave(replacement.id) }
let legacy = try faulty.legacy()
let message = Data("header.payload".utf8)
let signature = try legacy.sign(message)
precondition(signature.rawRepresentation.count == 64 && original.publicKey.isValidSignature(signature, for: message))

faulty = keys
faulty.create = { throw ProofKeys.Failure.unavailable }
fails { try faulty.prepare() }
faulty = keys
faulty.read = { _ in throw ProofKeys.Failure.unreadable }
fails { try faulty.prepare() }
fails { try faulty.legacy() }
faulty = keys
faulty.add = { _, _ in throw ProofKeys.Failure.writeFailed }
fails { try faulty.prepare() }
fails { try keys.enclave(replacement.id) }
precondition(storage == ["P-256": original.rawRepresentation])

faulty = keys
faulty.open = { _ in throw ProofKeys.Failure.unreadable }
fails { try faulty.prepare() }
let preserved = try faulty.legacy()
precondition(preserved.id == legacy.id)
keys.create = { fatalError("A saved handle must not be replaced") }
let id = try keys.prepare()
let reopened = try keys.enclave(id)
let proof = try reopened.sign(message)
precondition(replacement.publicKey.isValidSignature(proof, for: message))
fails { try keys.enclave(legacy.id) }
storage["P-256.enclave.v1"] = Data()
fails { try keys.prepare() }
fails { try keys.enclave(id) }
storage["P-256"] = Data()
fails { try keys.legacy() }
storage.removeAll()
fails { try keys.legacy() }
fails { try keys.enclave(id) }
precondition(storage.isEmpty)
print("Proof key lifecycle passed")
#if targetEnvironment(simulator)
import os
if SecureEnclave.isAvailable {
  var native = ProofKeys()
  native.read = { storage[$0] }
  native.add = { storage[$0] = $1 }
  do {
    let bound = try native.prepare()
    let restored = try native.enclave(bound)
    let signed = try restored.sign(message)
    precondition(restored.publicKey.isValidSignature(signed, for: message))
    print("Simulator CryptoKit creation, restoration and signing passed")
  } catch {
    print("Simulator CryptoKit failed:", error)
    exit(1)
  }
} else {
  fails { try ProofKeys().prepare() }
}
Logger(subsystem: "dev.pitter.proof.tests", category: "lifecycle").notice("Proof key lifecycle passed")
#endif

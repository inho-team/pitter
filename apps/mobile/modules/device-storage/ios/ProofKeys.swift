import CryptoKit
import Foundation
import Security

struct ProofSigner {
  let publicKey: P256.Signing.PublicKey
  let sign: (Data) throws -> P256.Signing.ECDSASignature

  var id: String { publicKey.x963Representation.base64EncodedString() }

  init(_ key: SecureEnclave.P256.Signing.PrivateKey) {
    publicKey = key.publicKey
    sign = { try key.signature(for: $0) }
  }

  init(legacy key: P256.Signing.PrivateKey) {
    publicKey = key.publicKey
    sign = { try key.signature(for: $0) }
  }
}

struct ProofKeys {
  enum Failure: Error { case unavailable, missing, changed, unreadable, writeFailed }
  private static let account = "P-256.enclave.v1"

  var available = { SecureEnclave.isAvailable }
  var read: (String) throws -> Data? = { account in
    var query = item(account)
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let bytes = result as? Data else { throw Failure.unreadable }
    return bytes
  }
  var add: (String, Data) throws -> Void = { account, handle in
    var query = item(account)
    query[kSecValueData as String] = handle
    query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { throw Failure.writeFailed }
  }
  var create: () throws -> (String, Data) = {
    guard let access = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, nil
    ) else { throw Failure.unavailable }
    let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    return (ProofSigner(key).id, key.dataRepresentation)
  }
  var open: (Data) throws -> ProofSigner = {
    ProofSigner(try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: $0))
  }

  private static func item(_ account: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "dev.pitter.proof",
      kSecAttrAccount as String: account,
    ]
  }

  // Only an explicit pairing can create a key. Reopen it before using the one-time code.
  func prepare() throws -> String {
    guard available() else { throw Failure.unavailable }
    if let handle = try read(Self.account) { return try open(handle).id }
    let (id, handle) = try create()
    try add(Self.account, handle)
    return try enclave(id).id
  }

  func enclave(_ id: String) throws -> ProofSigner {
    guard available() else { throw Failure.unavailable }
    guard let handle = try read(Self.account) else { throw Failure.missing }
    let key = try open(handle)
    guard key.id == id else { throw Failure.changed }
    return key
  }

  // Existing tokens are bound to the original public key until the user pairs again.
  func legacy() throws -> ProofSigner {
    guard let raw = try read("P-256") else { throw Failure.missing }
    return ProofSigner(legacy: try P256.Signing.PrivateKey(rawRepresentation: raw))
  }
}

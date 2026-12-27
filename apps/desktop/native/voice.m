#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <node_api.h>

static napi_value keyDown(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value arg, result;
  uint32_t key;
  napi_get_cb_info(env, info, &count, &arg, NULL, NULL);
  bool down = count && napi_get_value_uint32(env, arg, &key) == napi_ok &&
              CGEventSourceKeyState(kCGEventSourceStateCombinedSessionState, key);
  napi_get_boolean(env, down, &result);
  return result;
}

static id attribute(AXUIElementRef element, CFStringRef name) {
  CFTypeRef value = NULL;
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return nil;
  return CFBridgingRelease(value);
}

static bool insert(NSString *text) {
  if (!text.length || !AXIsProcessTrusted()) return false;
  AXUIElementRef system = AXUIElementCreateSystemWide();
  id focus = attribute(system, kAXFocusedUIElementAttribute);
  CFRelease(system);
  if (!focus || CFGetTypeID((__bridge CFTypeRef)focus) != AXUIElementGetTypeID()) return false;
  AXUIElementRef field = (__bridge AXUIElementRef)focus;
  pid_t pid;
  if (AXUIElementGetPid(field, &pid) != kAXErrorSuccess || pid == getpid() ||
      pid != NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier) return false;
  id role = attribute(field, kAXRoleAttribute);
  if (![role isEqual:@"AXTextArea"] && ![role isEqual:@"AXTextField"] && ![role isEqual:@"AXComboBox"]) return false;
  id subrole = attribute(field, kAXSubroleAttribute);
  if ([subrole isEqual:@"AXSecureTextField"] || [attribute(field, CFSTR("AXProtectedContent")) isEqual:@YES]) return false;
  Boolean writable = false;
  if (AXUIElementIsAttributeSettable(field, kAXSelectedTextAttribute, &writable) != kAXErrorSuccess || !writable ||
      ![attribute(field, kAXFocusedAttribute) isEqual:@YES]) return false;
  return AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute, (__bridge CFStringRef)text) == kAXErrorSuccess;
}

static napi_value insertText(napi_env env, napi_callback_info info) {
  size_t count = 1, length = 0;
  napi_value arg, result;
  napi_get_cb_info(env, info, &count, &arg, NULL, NULL);
  bool ok = false;
  if (count && napi_get_value_string_utf16(env, arg, NULL, 0, &length) == napi_ok && length) {
    char16_t *buffer = calloc(length + 1, sizeof(char16_t));
    if (buffer && napi_get_value_string_utf16(env, arg, buffer, length + 1, &length) == napi_ok)
      ok = insert([NSString stringWithCharacters:(unichar *)buffer length:length]);
    free(buffer);
  }
  napi_get_boolean(env, ok, &result);
  return result;
}

void addVoice(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "keyDown", NAPI_AUTO_LENGTH, keyDown, NULL, &function);
  napi_set_named_property(env, exports, "keyDown", function);
  napi_create_function(env, "insertText", NAPI_AUTO_LENGTH, insertText, NULL, &function);
  napi_set_named_property(env, exports, "insertText", function);
}

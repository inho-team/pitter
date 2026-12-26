// A passive tap. Never consume events or request Accessibility/Input Monitoring.
#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#include <node_api.h>

static CFMachPortRef tap;
static CFRunLoopSourceRef source;
static napi_threadsafe_function notifyStop;
static bool pending;

static CGEventRef observe(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *context) {
  const CGEventFlags required = kCGEventFlagMaskControl | kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand;
  const CGEventFlags mask = required | kCGEventFlagMaskShift;
  if (type == kCGEventKeyDown && CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode) == kVK_Escape &&
      (CGEventGetFlags(event) & mask) == required && !pending) {
    pending = true;
    napi_call_threadsafe_function(notifyStop, NULL, napi_tsfn_nonblocking);
  }
  return event;
}

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
  if (!env || !callback) return;
  napi_value receiver;
  napi_get_undefined(env, &receiver);
  if (napi_call_function(env, receiver, callback, 0, NULL, NULL) == napi_ok) pending = false;
}

static void dispose(void *context) {
  if (source) {
    CFRunLoopSourceInvalidate(source);
    CFRelease(source);
    source = NULL;
  }
  if (tap) {
    CFMachPortInvalidate(tap);
    CFRelease(tap);
    tap = NULL;
  }
  if (notifyStop) {
    napi_release_threadsafe_function(notifyStop, napi_tsfn_abort);
    notifyStop = NULL;
    pending = false;
  }
}

static napi_value disarm(napi_env env, napi_callback_info info) {
  napi_remove_env_cleanup_hook(env, dispose, NULL);
  dispose(NULL);
  return NULL;
}

static napi_value state(napi_env env, napi_callback_info info) {
  const char *value = "unarmed";
  if (IsSecureEventInputEnabled()) value = "secure";
  else if (!pending && tap && source && CGEventTapIsEnabled(tap) && AXIsProcessTrusted() &&
           CGPreflightListenEventAccess()) value = "armed";
  napi_value result;
  napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result);
  return result;
}

static napi_value arm(napi_env env, napi_callback_info info) {
  if (tap || !NSThread.isMainThread || !AXIsProcessTrusted() || !CGPreflightListenEventAccess()) return NULL;
  size_t argc = 1;
  napi_value callback, name;
  napi_get_cb_info(env, info, &argc, &callback, NULL, NULL);
  napi_create_string_utf8(env, "pitterComputerStop", NAPI_AUTO_LENGTH, &name);
  if (argc != 1 || napi_create_threadsafe_function(env, callback, NULL, name, 0, 1, NULL, NULL, NULL,
                                                   deliver, &notifyStop) != napi_ok) return NULL;
  napi_unref_threadsafe_function(env, notifyStop);
  tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionListenOnly,
                         CGEventMaskBit(kCGEventKeyDown), observe, NULL);
  if (tap) source = CFMachPortCreateRunLoopSource(NULL, tap, 0);
  if (!source) {
    dispose(NULL);
    return NULL;
  }
  napi_add_env_cleanup_hook(env, dispose, NULL);
  CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
  return NULL;
}

void exportComputerStop(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
    {.utf8name = "arm", .method = arm},
    {.utf8name = "disarm", .method = disarm},
    {.utf8name = "state", .method = state},
  };
  napi_define_properties(env, exports, 3, methods);
}

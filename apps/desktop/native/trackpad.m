// App-local scroll phases for Pitter. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
#import <AppKit/AppKit.h>
#include <node_api.h>

extern void addVoice(napi_env, napi_value);
extern void exportComputerStop(napi_env, napi_value);

static id monitor;
static napi_ref receiver;

static void shutdownObserver(void *data) {
  if (monitor) [NSEvent removeMonitor:monitor];
  monitor = nil;
  if (receiver) napi_delete_reference((napi_env)data, receiver);
  receiver = NULL;
}

// Deliver on the AppKit thread before Electron handles the same event.
// Momentum has its own phase and must never start a second gesture.
static void publish(napi_env env, const char *phase) {
  napi_handle_scope handles;
  if (napi_open_handle_scope(env, &handles) != napi_ok) return;
  napi_value callback, global, value;
  if (napi_get_reference_value(env, receiver, &callback) == napi_ok &&
      napi_get_global(env, &global) == napi_ok &&
      napi_create_string_utf8(env, phase, NAPI_AUTO_LENGTH, &value) == napi_ok) {
    napi_make_callback(env, NULL, global, callback, 1, &value, NULL);
  }
  napi_close_handle_scope(env, handles);
}

static bool observe(napi_env env, napi_callback_info info) {
  if (![NSThread isMainThread] || monitor) return false;
  size_t count = 1;
  napi_value handler;
  napi_valuetype type;
  if (napi_get_cb_info(env, info, &count, &handler, NULL, NULL) != napi_ok || count != 1 ||
      napi_typeof(env, handler, &type) != napi_ok || type != napi_function ||
      napi_create_reference(env, handler, 1, &receiver) != napi_ok) return false;

  monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *e) {
    if (e.hasPreciseScrollingDeltas && e.momentumPhase == NSEventPhaseNone) {
      if (e.phase & NSEventPhaseCancelled) publish(env, "cancel");
      else if (e.phase & NSEventPhaseEnded) publish(env, "lift");
      else if (e.phase & NSEventPhaseBegan) publish(env, "begin");
    }
    return e;
  }];
  if (monitor && napi_add_env_cleanup_hook(env, shutdownObserver, env) == napi_ok) return true;
  shutdownObserver(env);
  return false;
}

static napi_value start(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_get_boolean(env, observe(env, info), &result);
  return result;
}

NAPI_MODULE_INIT() {
  exportComputerStop(env, exports);
  addVoice(env, exports);
  napi_property_descriptor entry = { .utf8name = "start", .method = start, .attributes = napi_default_jsproperty };
  napi_define_properties(env, exports, 1, &entry);
  return exports;
}

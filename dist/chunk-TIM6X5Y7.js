// src/backend.ts
var CAPABILITIES = ["capture", "cheap_hash", "front_sig", "input_mouse", "input_keys", "type_unicode", "paste", "scroll", "drag", "windows_list", "window_focus", "state_snapshot", "element_scan", "element_press", "element_set_value", "menu_by_name", "region_capture", "system_dialog_detect", "dpi_aware", "window_stack"];
var CAPABILITY_TABLE = {
  x11: { capture: "yes", cheap_hash: "yes", front_sig: "yes", input_mouse: "yes", input_keys: "yes", type_unicode: "yes", paste: "no", scroll: "yes", drag: "yes", windows_list: "yes", window_focus: "yes", state_snapshot: "yes", element_scan: "no", element_press: "no", element_set_value: "no", menu_by_name: "no", region_capture: "yes", system_dialog_detect: "no", dpi_aware: "no", window_stack: "yes" },
  macos: { capture: "yes", cheap_hash: "untested", front_sig: "no", input_mouse: "yes", input_keys: "yes", type_unicode: "yes", paste: "yes", scroll: "yes", drag: "yes", windows_list: "yes", window_focus: "yes", state_snapshot: "yes", element_scan: "yes", element_press: "yes", element_set_value: "yes", menu_by_name: "yes", region_capture: "yes", system_dialog_detect: "yes", dpi_aware: "yes", window_stack: "untested" },
  // Windows: built and unit-tested against a protocol fake; NOT yet run on Windows. Every 'untested' becomes 'yes' only from a field run (test/field-windows.ps1).
  windows: { capture: "untested", cheap_hash: "untested", front_sig: "untested", input_mouse: "untested", input_keys: "untested", type_unicode: "untested", paste: "untested", scroll: "untested", drag: "untested", windows_list: "untested", window_focus: "untested", state_snapshot: "untested", element_scan: "untested", element_press: "untested", element_set_value: "untested", menu_by_name: "no", region_capture: "untested", system_dialog_detect: "untested", dpi_aware: "untested", window_stack: "untested" }
};

export {
  CAPABILITIES,
  CAPABILITY_TABLE
};
//# sourceMappingURL=chunk-TIM6X5Y7.js.map

namespace System.Windows.Forms { public static class Clipboard { public static bool ContainsText() { return false; } public static string GetText() { return ""; } public static void SetText(string s) {} public static void Clear() {} public static IDataObjectStub GetDataObject() { return null; } } public interface IDataObjectStub { string[] GetFormats(); } }
namespace System.Windows { public struct Rect { public double X, Y, Width, Height; } public struct Point { public Point(double x, double y) { X = x; Y = y; } public double X, Y; } }
namespace System.Windows.Automation {
  public class ControlType { public string ProgrammaticName { get { return ""; } } }
  public class AutomationElement {
    public struct AutomationElementInformation { public string Name, AutomationId, ClassName; public bool IsPassword, IsEnabled, HasKeyboardFocus, IsOffscreen; public int ProcessId, NativeWindowHandle; public ControlType ControlType; public System.Windows.Rect BoundingRectangle; }
    public AutomationElementInformation Current { get { return new AutomationElementInformation(); } }
    public static AutomationElement FromHandle(System.IntPtr h) { return null; }
    public static AutomationElement FromPoint(System.Windows.Point p) { return null; }
    public bool TryGetCurrentPattern(AutomationPattern p, out object o) { o = null; return false; }
    public void SetFocus() {}
  }
  public class AutomationPattern {}
  public class TreeWalker { public static TreeWalker ControlViewWalker { get { return null; } } public AutomationElement GetFirstChild(AutomationElement e) { return null; } public AutomationElement GetNextSibling(AutomationElement e) { return null; } }
  public class ValuePattern { public static AutomationPattern Pattern; public struct I { public string Value; public bool IsReadOnly; } public I Current { get { return new I(); } } public void SetValue(string s) {} }
  public class TextRangeStub { public string GetText(int maxLength) { return ""; } }
  public class TextPattern { public static AutomationPattern Pattern; public TextRangeStub DocumentRange { get { return null; } } }
  public class InvokePattern { public static AutomationPattern Pattern; public void Invoke() {} }
  public class TogglePattern { public static AutomationPattern Pattern; public void Toggle() {} }
  public class SelectionItemPattern { public static AutomationPattern Pattern; public void Select() {} }
  public enum ExpandCollapseState { Collapsed, Expanded }
  public class ExpandCollapsePattern { public static AutomationPattern Pattern; public struct I { public ExpandCollapseState ExpandCollapseState; } public I Current { get { return new I(); } } public void Expand() {} public void Collapse() {} }
}

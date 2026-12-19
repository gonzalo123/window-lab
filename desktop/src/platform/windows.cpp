#define NOMINMAX
#include <windows.h>

#include <algorithm>
#include <d3d11.h>
#include <dwmapi.h>
#include <dxgi.h>
#include <fcntl.h>
#include <io.h>
#include <iostream>
#include <sstream>
#include <thread>
#include <vector>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.h>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;

namespace {
[[noreturn]] void stop(const char *s) {
  std::cerr << s << std::endl;
  ExitProcess(1);
}
struct Window {
  HWND hwnd;
  DWORD pid;
  handle process;
  std::wstring name;
};
BOOL CALLBACK enumerate(HWND h, LPARAM data) {
  if (!IsWindowVisible(h) || IsIconic(h) || GetWindow(h, GW_OWNER) ||
      !GetWindowTextLengthW(h))
    return TRUE;
  DWORD pid = 0, cloaked = 1;
  GetWindowThreadProcessId(h, &pid);
  DwmGetWindowAttribute(h, DWMWA_CLOAKED, &cloaked, sizeof cloaked);
  if (cloaked || h == GetConsoleWindow() || h == GetShellWindow())
    return TRUE;
  handle process{
      OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid)};
  wchar_t path[1024]{}, title[512]{};
  DWORD size = 1024;
  if (!process || !QueryFullProcessImageNameW(process.get(), 0, path, &size) ||
      !GetWindowTextW(h, title, 512))
    return TRUE;
  std::wstring app(path);
  app = app.substr(app.find_last_of(L'\\') + 1);
  for (auto blocked :
       {L"WindowsTerminal.exe", L"conhost.exe", L"cmd.exe", L"powershell.exe",
        L"pwsh.exe", L"1Password.exe", L"Codex.exe"})
    if (!_wcsicmp(app.c_str(), blocked))
      return TRUE;
  auto &choices = *reinterpret_cast<std::vector<Window> *>(data);
  auto label = app + L" — " + title;
  std::replace_if(
      label.begin(), label.end(), [](wchar_t c) { return c < 32; }, L' ');
  choices.push_back({h, pid, std::move(process), label});
  return TRUE;
}

RECT bounds(Window const &w) {
  DWORD pid = 0, cloaked = 1;
  RECT r{};
  GetWindowThreadProcessId(w.hwnd, &pid);
  DwmGetWindowAttribute(w.hwnd, DWMWA_CLOAKED, &cloaked, sizeof cloaked);
  if (pid != w.pid || WaitForSingleObject(w.process.get(), 0) != WAIT_TIMEOUT ||
      !IsWindowVisible(w.hwnd) || IsIconic(w.hwnd) || cloaked ||
      FAILED(DwmGetWindowAttribute(w.hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &r,
                                   sizeof r)))
    stop("Window unavailable.");
  return r;
}

bool focused(HWND h) {
  GUITHREADINFO g{sizeof g};
  return GetForegroundWindow() == h && GetGUIThreadInfo(0, &g) &&
         g.hwndActive == h && !g.hwndCapture && !g.hwndMenuOwner &&
         g.hwndFocus && GetAncestor(g.hwndFocus, GA_ROOT) == h;
}

bool inject(Window const &w, RECT observed, std::string const &line) {
  auto h = w.hwnd;
  std::istringstream in(line);
  std::string kind;
  in >> kind;
  std::vector<INPUT> events;
  auto key = [&](WORD vk, WORD scan, DWORD flags) {
    INPUT i{};
    i.type = INPUT_KEYBOARD;
    i.ki.wVk = vk;
    i.ki.wScan = scan;
    i.ki.dwFlags = flags;
    events.push_back(i);
    i.ki.dwFlags |= KEYEVENTF_KEYUP;
    events.push_back(i);
  };
  auto safe = [&] {
    auto r = bounds(w);
    for (int k : {VK_LWIN, VK_RWIN, VK_CONTROL, VK_MENU, VK_SHIFT, VK_LBUTTON,
                  VK_RBUTTON})
      if (GetAsyncKeyState(k) & 0x8000)
        return false;
    return EqualRect(&r, &observed) && focused(h);
  };
  if (!safe())
    return false;
  if (kind == "click" || kind == "scroll") {
    POINT p{}, actual{};
    if (!(in >> p.x >> p.y) || !PtInRect(&observed, p) ||
        GetAncestor(WindowFromPoint(p), GA_ROOT) != h ||
        !SetCursorPos(p.x, p.y) || !GetCursorPos(&actual) || actual.x != p.x ||
        actual.y != p.y || GetAncestor(WindowFromPoint(actual), GA_ROOT) != h)
      return false;
    INPUT i{};
    i.type = INPUT_MOUSE;
    if (kind == "scroll") {
      int lines;
      if (!(in >> lines))
        return false;
      i.mi.dwFlags = MOUSEEVENTF_WHEEL;
      i.mi.mouseData = lines * WHEEL_DELTA;
    } else {
      i.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
      events.push_back(i);
      i.mi.dwFlags = MOUSEEVENTF_LEFTUP;
    }
    events.push_back(i);
  } else if (kind == "text") {
    WORD unit;
    while (in >> unit)
      key(0, unit, KEYEVENTF_UNICODE);
  } else {
    const std::pair<const char *, WORD> keys[] = {
        {"left", VK_LEFT}, {"right", VK_RIGHT},   {"up", VK_UP},
        {"down", VK_DOWN}, {"delete", VK_DELETE}, {"backspace", VK_BACK}};
    for (auto [name, vk] : keys)
      if (kind == name)
        key(vk, 0, vk == VK_BACK ? 0 : KEYEVENTF_EXTENDEDKEY);
  }
  if (events.empty() || !safe())
    return false;
  if (SendInput(static_cast<UINT>(events.size()), events.data(),
                sizeof(INPUT)) != events.size())
    stop("Input outcome unknown. Check privileges.");
  return true;
}

void serve(bool armed) {
  init_apartment(apartment_type::multi_threaded);
  if (!GraphicsCaptureSession::IsSupported())
    stop("Windows Graphics Capture unavailable.");
  std::vector<Window> choices;
  EnumWindows(enumerate, reinterpret_cast<LPARAM>(&choices));
  for (size_t i = 0; i < choices.size(); ++i)
    std::cout << i << ")  " << to_string(choices[i].name) << '\n';
  std::cout << "." << std::endl;
  size_t index;
  if (!(std::cin >> index) || index >= choices.size())
    stop("Invalid selection.");
  std::string line;
  std::getline(std::cin, line);
  auto &w = choices[index];
  auto factory = get_activation_factory<GraphicsCaptureItem,
                                        IGraphicsCaptureItemInterop>();
  GraphicsCaptureItem item{nullptr};
  check_hresult(factory->CreateForWindow(w.hwnd, guid_of<GraphicsCaptureItem>(),
                                         put_abi(item)));
  item.Closed(
      [](auto const &, auto const &) { stop("Selected window closed."); });
  com_ptr<ID3D11Device> device;
  com_ptr<ID3D11DeviceContext> context;
  check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
                                  D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0,
                                  D3D11_SDK_VERSION, device.put(), nullptr,
                                  context.put()));
  com_ptr<::IInspectable> inspectable;
  check_hresult(CreateDirect3D11DeviceFromDXGIDevice(
      device.as<IDXGIDevice>().get(), inspectable.put()));
  auto gpu = inspectable.as<IDirect3DDevice>();
  std::cout << (armed ? "ready" : "view") << std::endl;
  // Register on the worker thread so only this queue receives approvals.
  // Stop stays on the independent main thread even during GPU stalls.
  bool listening = false;
  RECT observed{};
  while (std::getline(std::cin, line)) {
    if (line == "listen" || line == "poll" || line == "cancel") {
      MSG message{};
      bool pressed = false;
      if (line != "poll" && listening) {
        UnregisterHotKey(nullptr, 2);
        listening = false;
      }
      while (PeekMessageW(&message, nullptr, WM_HOTKEY, WM_HOTKEY, PM_REMOVE)) {
        if (message.wParam == 2)
          pressed = true;
      }
      if (line == "poll") {
        std::cout << (listening && pressed && focused(w.hwnd) ? "approved"
                                                              : "waiting")
                  << std::endl;
      } else if (line == "listen") {
        listening =
            armed && RegisterHotKey(nullptr, 2,
                                    MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 'A');
        std::cout << (listening ? "ok" : "denied") << std::endl;
      } else {
        std::cout << "ok" << std::endl;
      }
      continue;
    }
    if (line != "frame") {
      std::cout << (armed && inject(w, observed, line) ? "ok" : "denied")
                << std::endl;
      continue;
    }
    observed = bounds(w);
    auto size = item.Size();
    if (size.Width < 1 || size.Height < 1 ||
        int64_t(size.Width) * size.Height > 16777216)
      stop("Unsupported dimensions.");
    // Start a new pool for each request so queued pre-action frames cannot
    // satisfy post-action observations. Never use a monitor fallback.
    auto pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        gpu, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, size);
    auto session = pool.CreateCaptureSession(item);
    session.IsCursorCaptureEnabled(false);
    session.IncludeSecondaryWindows(false);
    session.StartCapture();
    Direct3D11CaptureFrame frame{nullptr};
    for (int i = 0; i < 200 && !frame; ++i) {
      Sleep(5);
      frame = pool.TryGetNextFrame();
    }
    if (!frame)
      stop("Capture timed out. Check Graphics Capture permissions.");
    auto s = frame.ContentSize();
    auto after = bounds(w);
    if (!EqualRect(&observed, &after) || s.Width != size.Width ||
        s.Height != size.Height || s.Width != observed.right - observed.left ||
        s.Height != observed.bottom - observed.top)
      stop("Window moved or capture does not match visible DWM bounds.");
    auto access = frame.Surface()
                      .as<::Windows::Graphics::DirectX::Direct3D11::
                              IDirect3DDxgiInterfaceAccess>();
    com_ptr<ID3D11Texture2D> texture, copy;
    check_hresult(
        access->GetInterface(__uuidof(ID3D11Texture2D), texture.put_void()));
    D3D11_TEXTURE2D_DESC desc{};
    texture->GetDesc(&desc);
    desc.Usage = D3D11_USAGE_STAGING;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    desc.BindFlags = desc.MiscFlags = 0;
    check_hresult(device->CreateTexture2D(&desc, nullptr, copy.put()));
    context->CopyResource(copy.get(), texture.get());
    D3D11_MAPPED_SUBRESOURCE map{};
    check_hresult(context->Map(copy.get(), 0, D3D11_MAP_READ, 0, &map));
    std::vector<unsigned char> bytes(s.Width * s.Height * 4);
    for (int y = 0; y < s.Height; ++y) {
      auto row = bytes.data() + y * s.Width * 4;
      memcpy(row, static_cast<unsigned char *>(map.pData) + y * map.RowPitch,
             s.Width * 4);
      for (int x = 0; x < s.Width * 4; x += 4)
        std::swap(row[x], row[x + 2]);
    }
    context->Unmap(copy.get(), 0);
    frame.Close();
    session.Close();
    pool.Close();
    std::cout << observed.left << " " << observed.top << " " << s.Width << " "
              << s.Height << " " << s.Width << " " << s.Height << " "
              << focused(w.hwnd) << '\n';
    std::cout.write(reinterpret_cast<char *>(bytes.data()), bytes.size())
        .flush();
  }
  ExitProcess(0);
}
} // namespace
int main() {
  _setmode(_fileno(stdout), _O_BINARY);
  if (!SetProcessDpiAwarenessContext(
          DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
    stop("Per-monitor DPI required.");
  bool armed = RegisterHotKey(nullptr, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
                              'X') != FALSE;
  std::thread([armed] {
    try {
      serve(armed);
    } catch (...) {
      stop("Windows capture failed. Check permissions and SDK support.");
    }
  }).detach();
  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0)
    if (msg.message == WM_HOTKEY)
      stop("Local stop.");
  return 1;
}

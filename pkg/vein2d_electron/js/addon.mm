/* The JavaScript side of vein2d.electron: puts native views behind the page of an Electron window,
 * each drawn by its library on a thread of its own. Used by main.js, on the main thread only. */
#import <Cocoa/Cocoa.h>
#include <atomic>
#include <deque>
#include <dlfcn.h>
#include <map>
#include <memory>
#include <mutex>
#include <node_api.h>
#include <string>
#include <thread>
#include <vector>
extern "C" {
#include "../host.h"
}

namespace {

struct Input { vein_input raw; std::string text; };
struct Report { bool ended; std::string text; };

struct View {
    vein_host host; /* first, so that the callbacks get back from it to the view */
    std::mutex lock;
    std::deque<Input> inputs;
    std::string message;
    /* Main thread only. */
    NSView *area;
    NSView *content;
    std::vector<NSRect> covered; /* where the page is in front, in points of the content view */
    uint32_t held = 0;           /* bits of the buttons that went down over the view */
    std::thread worker;
    std::atomic<bool> finished{false};
    napi_threadsafe_function report;

    void push(vein_input raw, std::string text = {}) {
        std::lock_guard<std::mutex> guard(lock);
        /* Only the newest position matters, and a busy view may be a while. */
        if (raw.kind == VEIN_MOVE && !inputs.empty() && inputs.back().raw.kind == VEIN_MOVE) inputs.pop_back();
        inputs.push_back({raw, std::move(text)});
    }
    void tell(bool ended, std::string text) {
        auto *r = new Report{ended, std::move(text)};
        if (napi_call_threadsafe_function(report, r, napi_tsfn_nonblocking) != napi_ok) delete r;
    }
};

std::map<uint32_t, std::unique_ptr<View>> views;
uint32_t last_id = 0;
id monitor;

bool next_input(vein_host *host, vein_input *out) {
    View *v = reinterpret_cast<View *>(host);
    std::lock_guard<std::mutex> guard(v->lock);
    if (v->inputs.empty()) return false;
    *out = v->inputs.front().raw;
    v->message = std::move(v->inputs.front().text);
    v->inputs.pop_front();
    return true;
}
void take_message(vein_host *host, uint8_t *out, size_t size) {
    View *v = reinterpret_cast<View *>(host);
    memcpy(out, v->message.data(), std::min(size, v->message.size()));
}
void send_text(vein_host *host, const uint8_t *text, size_t size) {
    reinterpret_cast<View *>(host)->tell(false, std::string(reinterpret_cast<const char *>(text), size));
}

/* The page counts from the top left. */
NSRect from_page(NSView *content, const double *r) {
    double y = content.flipped ? r[1] : content.bounds.size.height - r[1] - r[3];
    return NSMakeRect(r[0], y, r[2], r[3]);
}

bool over_window_button(NSWindow *window, NSPoint at) {
    for (NSWindowButton kind : {NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton}) {
        NSButton *b = [window standardWindowButton:kind];
        if (b && !b.hidden && NSPointInRect([b convertPoint:at fromView:nil], b.bounds)) return true;
    }
    return false;
}

/* Gets the mouse before the page does, so the view follows it even while JavaScript is busy. */
void pass_on(NSEvent *e) {
    for (auto &[id, v] : views) {
        if (!e.window || e.window != v->content.window) continue;
        NSPoint in_content = [v->content convertPoint:e.locationInWindow fromView:nil];
        NSPoint p = [v->area convertPoint:e.locationInWindow fromView:nil];
        bool inside = NSPointInRect(p, v->area.bounds) && !over_window_button(e.window, e.locationInWindow);
        for (NSRect r : v->covered) inside = inside && !NSPointInRect(in_content, r);
        if (!v->area.flipped) p.y = v->area.bounds.size.height - p.y;
        vein_input raw = {.x = (float)p.x, .y = (float)p.y};
        uint32_t bit = 1u << std::min<NSInteger>(e.type == NSEventTypeScrollWheel || e.type == NSEventTypeMagnify || e.type == NSEventTypeMouseMoved ? 0 : e.buttonNumber, 31);
        /* SDL's numbers: left, middle, right. */
        auto button = [&] { return e.buttonNumber == 0 ? 1u : e.buttonNumber == 1 ? 3u : e.buttonNumber == 2 ? 2u : (uint32_t)e.buttonNumber + 1; };
        switch (e.type) {
        case NSEventTypeLeftMouseDown: case NSEventTypeRightMouseDown: case NSEventTypeOtherMouseDown:
            if (!inside) continue;
            v->held |= bit; raw.kind = VEIN_DOWN; raw.button = button();
            break;
        case NSEventTypeLeftMouseUp: case NSEventTypeRightMouseUp: case NSEventTypeOtherMouseUp:
            if (!(v->held & bit)) continue;
            v->held &= ~bit; raw.kind = VEIN_UP; raw.button = button();
            break;
        case NSEventTypeScrollWheel: {
            if (!inside) continue;
            float unit = e.hasPreciseScrollingDeltas ? 0.1f : 1.0f;
            raw = {.kind = VEIN_WHEEL, .x = (float)-e.scrollingDeltaX * unit, .y = (float)e.scrollingDeltaY * unit};
            break;
        }
        case NSEventTypeMagnify:
            if (!inside) continue;
            raw = {.kind = VEIN_PINCH, .x = 1 + (float)e.magnification};
            break;
        default:
            if (!inside && !v->held) continue;
            raw.kind = VEIN_MOVE;
        }
        v->push(raw);
    }
}

void watch_mouse() {
    if (monitor) return;
    NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged | NSEventMaskRightMouseDown |
        NSEventMaskRightMouseUp | NSEventMaskRightMouseDragged | NSEventMaskOtherMouseDown | NSEventMaskOtherMouseUp |
        NSEventMaskOtherMouseDragged | NSEventMaskMouseMoved | NSEventMaskScrollWheel | NSEventMaskMagnify;
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *e) { pass_on(e); return e; }];
}

struct Call {
    napi_env env;
    napi_value args[5];
    size_t count = 5;
    Call(napi_env env, napi_callback_info info) : env(env) { napi_get_cb_info(env, info, &count, args, nullptr, nullptr); }
    std::string text(int i) {
        size_t n = 0;
        if (napi_get_value_string_utf8(env, args[i], nullptr, 0, &n) != napi_ok) return {};
        std::string s(n + 1, 0);
        napi_get_value_string_utf8(env, args[i], s.data(), n + 1, &n);
        s.resize(n);
        return s;
    }
    std::vector<double> numbers(int i) {
        uint32_t n = 0;
        napi_get_array_length(env, args[i], &n);
        std::vector<double> out(n);
        for (uint32_t k = 0; k < n; k++) {
            napi_value v;
            napi_get_element(env, args[i], k, &v);
            napi_get_value_double(env, v, &out[k]);
        }
        return out;
    }
    View *view() {
        uint32_t id = 0;
        napi_get_value_uint32(env, args[0], &id);
        auto found = views.find(id);
        return found == views.end() ? nullptr : found->second.get();
    }
    napi_value fail(const std::string &why) { napi_throw_error(env, nullptr, why.c_str()); return nullptr; }
};

void call_back(napi_env env, napi_value callback, void *, void *data) {
    std::unique_ptr<Report> r(static_cast<Report *>(data));
    if (!env) return;
    napi_value self, args[2];
    napi_get_undefined(env, &self);
    napi_get_boolean(env, r->ended, &args[0]);
    napi_create_string_utf8(env, r->text.data(), r->text.size(), &args[1]);
    napi_call_function(env, self, callback, 2, args, nullptr);
}

/* open(library, windowHandle, [x, y, width, height], (ended, text) => ...) -> id */
napi_value Open(napi_env env, napi_callback_info info) {
    Call call(env, info);
    std::string path = call.text(0);
    void *library = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!library) return call.fail(dlerror());
    auto run = (void (*)(uint64_t))dlsym(library, "vein_view_run");
    auto enter = (int32_t (*)())dlsym(library, "blood_thread_enter");
    auto leave = (void (*)())dlsym(library, "blood_thread_leave");
    auto trap_code = (int32_t (*)())dlsym(library, "blood_last_trap_code");
    auto trap_text = (const char *(*)())dlsym(library, "blood_last_trap_msg");
    if (!run || !enter || !leave || !trap_code || !trap_text) return call.fail(path + " has no vein_view_run made by Blood");
    void *handle;
    size_t size;
    if (napi_get_buffer_info(env, call.args[1], &handle, &size) != napi_ok || size < sizeof(void *)) return call.fail("open needs a window handle");
    NSWindow *window = (*(__unsafe_unretained NSView **)handle).window;
    std::vector<double> at = call.numbers(2);
    if (!window || at.size() != 4) return call.fail("open needs a window and four numbers");

    auto made = std::make_unique<View>();
    View *v = made.get();
    v->content = window.contentView;
    v->area = [[NSView alloc] initWithFrame:from_page(v->content, at.data())];
    v->area.wantsLayer = YES;
    /* Follows the window at once; the page corrects it when it gets around to it. */
    v->area.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [v->content addSubview:v->area positioned:NSWindowBelow relativeTo:nil];
    window.acceptsMouseMovedEvents = YES;
    v->host = {(__bridge void *)v->area, next_input, take_message, send_text};
    napi_value name;
    napi_create_string_utf8(env, "vein2d", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, call.args[3], nullptr, name, 0, 1, nullptr, nullptr, nullptr, call_back, &v->report) != napi_ok) {
        [v->area removeFromSuperview];
        return call.fail("open needs a function to call");
    }
    watch_mouse();
    v->worker = std::thread([=] {
        std::string why;
        if (enter()) why = "Blood refused the thread";
        else {
            run((uint64_t)&v->host);
            if (trap_code()) why = trap_text();
            leave();
        }
        v->tell(true, why);
        v->finished = true;
    });
    views[++last_id] = std::move(made);
    napi_value id;
    napi_create_uint32(env, last_id, &id);
    return id;
}

/* place(id, [x, y, width, height], [x, y, width, height, ...]): where the view is, and what covers it */
napi_value Place(napi_env env, napi_callback_info info) {
    Call call(env, info);
    View *v = call.view();
    std::vector<double> at = call.numbers(1), over = call.numbers(2);
    if (!v || at.size() != 4) return nullptr;
    NSRect frame = from_page(v->content, at.data());
    if (!NSEqualRects(frame, v->area.frame)) v->area.frame = frame;
    v->covered.clear();
    for (size_t i = 0; i + 3 < over.size(); i += 4) v->covered.push_back(from_page(v->content, &over[i]));
    return nullptr;
}

/* send(id, text) */
napi_value Send(napi_env env, napi_callback_info info) {
    Call call(env, info);
    std::string text = call.text(1);
    vein_input raw = {.kind = VEIN_MESSAGE, .size = (uint32_t)text.size()};
    if (View *v = call.view()) v->push(raw, std::move(text));
    return nullptr;
}

/* close(id) -> whether the view ended in time. One that hangs is left behind instead of hanging Electron. */
napi_value Close(napi_env env, napi_callback_info info) {
    Call call(env, info);
    View *v = call.view();
    bool ended = true;
    if (v) {
        uint32_t id;
        napi_get_value_uint32(env, call.args[0], &id);
        std::unique_ptr<View> gone = std::move(views[id]);
        views.erase(id);
        v->push({.kind = VEIN_CLOSE});
        /* The view closes its window on this thread, so the queue has to go on. */
        NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:2];
        while (!v->finished && limit.timeIntervalSinceNow > 0) CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.005, true);
        ended = v->finished;
        [v->area removeFromSuperview];
        if (ended) {
            v->worker.join();
            napi_release_threadsafe_function(v->report, napi_tsfn_abort);
        } else {
            v->worker.detach();
            napi_unref_threadsafe_function(env, v->report);
            gone.release();
        }
    }
    napi_value result;
    napi_get_boolean(env, ended, &result);
    return result;
}

} // namespace

NAPI_MODULE_INIT() {
    struct { const char *name; napi_callback call; } all[] = {{"open", Open}, {"place", Place}, {"send", Send}, {"close", Close}};
    for (auto &f : all) {
        napi_value made;
        napi_create_function(env, f.name, NAPI_AUTO_LENGTH, f.call, nullptr, &made);
        napi_set_named_property(env, exports, f.name, made);
    }
    return exports;
}

/* Windows inside another program's view, such as Electron's. The host's main thread runs its own
 * event loop, and the drawing happens on a thread of its own, so whatever AppKit wants on the main
 * thread is sent there. */
#include <Cocoa/Cocoa.h>
#include <QuartzCore/QuartzCore.h>
#include <SDL3/SDL.h>
#include <pthread.h>

/* Set on a window made by bsdl_open_window_in: the view it draws in, and that view's Metal layer. */
#define VIEW "bsdl.view"
#define LAYER "bsdl.layer"

typedef struct {
    NSView *view;
    SDL_Window *window;
    SDL_GPUDevice *device;
    bool ok;
    char error[256];
} job;

static void *property(SDL_Window *window, const char *name) {
    return SDL_GetPointerProperty(SDL_GetWindowProperties(window), name, NULL);
}

/* SDL keeps one error message per thread, so it has to come along. */
static bool on_main(job *j, dispatch_function_t work) {
    if (pthread_main_np()) work(j);
    else dispatch_sync_f(dispatch_get_main_queue(), j, work);
    if (!j->ok) SDL_SetError("%s", j->error);
    return j->ok;
}

static void finish(job *j, bool ok) {
    j->ok = ok;
    if (!ok) SDL_strlcpy(j->error, SDL_GetError(), sizeof j->error);
}

static void open_job(void *p) {
    job *j = p;
    NSWindow *host = j->view.window;
    if (!host) {
        SDL_SetError("the view is not in a window");
        return finish(j, false);
    }
    if (!SDL_InitSubSystem(SDL_INIT_VIDEO)) return finish(j, false);
    /* SDL_GPU refuses windows that aren't opaque, and SDL changes the title. */
    BOOL opaque = host.opaque;
    NSString *title = [host.title copy];
    host.opaque = YES;
    SDL_PropertiesID options = SDL_CreateProperties();
    /* SDL would make any other view the content of the window. */
    SDL_SetPointerProperty(options, SDL_PROP_WINDOW_CREATE_COCOA_VIEW_POINTER, host.contentView);
    SDL_SetBooleanProperty(options, SDL_PROP_WINDOW_CREATE_HIGH_PIXEL_DENSITY_BOOLEAN, true);
    j->window = SDL_CreateWindowWithProperties(options);
    finish(j, j->window != NULL);
    SDL_DestroyProperties(options);
    host.opaque = opaque;
    host.title = title;
    [title release];
    if (j->ok) {
        SDL_SetPointerProperty(SDL_GetWindowProperties(j->window), VIEW, [j->view retain]);
    } else {
        SDL_QuitSubSystem(SDL_INIT_VIDEO);
    }
}

/* The window's title and size stay the host's: only `view` is drawn in. */
SDL_Window *bsdl_open_window_in(uint64_t view) {
    job j = {.view = (NSView *)(uintptr_t)view};
    on_main(&j, open_job);
    return j.window;
}

static void claim_job(void *p) {
    job *j = p;
    NSView *view = property(j->window, VIEW);
    NSView *content = view.window.contentView;
    NSArray<NSView *> *before = [content.subviews copy];
    finish(j, SDL_ClaimWindowForGPUDevice(j->device, j->window));
    /* SDL puts its Metal view in front of everything in the window. */
    for (NSView *made in j->ok ? [[content.subviews copy] autorelease] : @[]) {
        if ([before containsObject:made] || ![made.layer isKindOfClass:CAMetalLayer.class]) continue;
        [made retain];
        [made removeFromSuperview];
        made.frame = view.bounds;
        [view addSubview:made];
        /* SDL sets this only when the view changes size later. */
        CAMetalLayer *layer = (CAMetalLayer *)made.layer;
        layer.drawableSize = CGSizeMake(made.bounds.size.width * layer.contentsScale, made.bounds.size.height * layer.contentsScale);
        SDL_SetPointerProperty(SDL_GetWindowProperties(j->window), LAYER, made.layer);
        [made release];
    }
    [before release];
    if (j->ok && !property(j->window, LAYER)) {
        SDL_ReleaseWindowFromGPUDevice(j->device, j->window);
        SDL_SetError("SDL made no Metal view in the host's window");
        finish(j, false);
    }
}

bool bsdl_claim_window(SDL_GPUDevice *device, SDL_Window *window) {
    if (!property(window, VIEW)) return SDL_ClaimWindowForGPUDevice(device, window);
    job j = {.device = device, .window = window};
    return on_main(&j, claim_job);
}

static void release_job(void *p) {
    job *j = p;
    SDL_ClearProperty(SDL_GetWindowProperties(j->window), LAYER);
    SDL_ReleaseWindowFromGPUDevice(j->device, j->window);
    j->ok = true;
}

void bsdl_release_window(SDL_GPUDevice *device, SDL_Window *window) {
    job j = {.device = device, .window = window};
    if (property(window, VIEW)) on_main(&j, release_job);
    else SDL_ReleaseWindowFromGPUDevice(device, window);
}

static void close_job(void *p) {
    job *j = p;
    NSView *view = property(j->window, VIEW);
    SDL_DestroyWindow(j->window);
    SDL_QuitSubSystem(SDL_INIT_VIDEO);
    [view release];
    j->ok = true;
}

void bsdl_destroy_window(SDL_Window *window) {
    job j = {.window = window};
    if (property(window, VIEW)) on_main(&j, close_job);
    else SDL_DestroyWindow(window);
}

/* The layer knows the size that is really drawn, and can be asked on any thread. */
bool bsdl_window_size(SDL_Window *window, int *width, int *height) {
    CAMetalLayer *layer = property(window, LAYER);
    if (!layer) return SDL_GetWindowSize(window, width, height);
    /* Nobody polls the events of these windows, so they would pile up. SDL's own view has seen them. */
    SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);
    CGSize pixels = layer.drawableSize;
    CGFloat density = layer.contentsScale > 0 ? layer.contentsScale : 1;
    *width = SDL_max(1, (int)lround(pixels.width / density));
    *height = SDL_max(1, (int)lround(pixels.height / density));
    return true;
}

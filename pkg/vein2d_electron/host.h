/* What js/addon.mm offers to the Blood side of a view. Every function may be called on any thread. */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { VEIN_MOVE = 1, VEIN_DOWN, VEIN_UP, VEIN_WHEEL, VEIN_PINCH, VEIN_MESSAGE, VEIN_CLOSE };

/* Mirrors `RawInput` in electron.blood. `size` is the length of a message in bytes. */
typedef struct {
    uint32_t kind;
    uint32_t button;
    uint32_t size;
    float x;
    float y;
} vein_input;

typedef struct vein_host {
    void *view; /* NSView */
    bool (*next)(struct vein_host *host, vein_input *out);
    /* Copies the message that `next` just announced. */
    void (*message)(struct vein_host *host, uint8_t *out, size_t size);
    void (*send)(struct vein_host *host, const uint8_t *text, size_t size);
} vein_host;

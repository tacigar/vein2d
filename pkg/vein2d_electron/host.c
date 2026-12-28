#include "host.h"

static vein_host *at(uint64_t host) { return (vein_host *)(uintptr_t)host; }

uint64_t vein_host_view(uint64_t host) { return (uint64_t)(uintptr_t)at(host)->view; }
bool vein_host_next(uint64_t host, vein_input *out) { return at(host)->next(at(host), out); }
void vein_host_message(uint64_t host, uint8_t *out, size_t size) { at(host)->message(at(host), out, size); }
void vein_host_send(uint64_t host, const uint8_t *text, size_t size) { at(host)->send(at(host), text, size); }

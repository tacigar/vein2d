/* Flattens the SDL calls whose arguments are nested or pointer-carrying structs, which Blood's
 * `extern service` cannot express. Everything else binds to SDL directly from sdl3.blood. */
#include <SDL3/SDL.h>
#include <string.h>

/* Mirrors `RawEvent` in sdl3.blood. */
typedef struct {
    uint32_t kind;
    uint32_t key;
} bsdl_event;

/* Mirrors `VertexAttribute` in sdl3.blood. */
typedef struct {
    uint32_t location;
    uint32_t format;
    uint32_t offset;
} bsdl_vertex_attribute;

#define BSDL_MAX_ATTRIBUTES 16

bool bsdl_poll_event(bsdl_event *out) {
    SDL_Event e;
    if (!SDL_PollEvent(&e)) return false;
    out->kind = e.type;
    out->key = (e.type == SDL_EVENT_KEY_DOWN || e.type == SDL_EVENT_KEY_UP) ? e.key.key : 0;
    return true;
}

SDL_GPUShader *bsdl_create_shader(SDL_GPUDevice *device, const uint8_t *code, size_t code_size,
                                  const char *entry, uint32_t format, uint32_t stage,
                                  uint32_t samplers, uint32_t uniform_buffers) {
    SDL_GPUShaderCreateInfo info = {
        .code = code,
        .code_size = code_size,
        .entrypoint = entry,
        .format = format,
        .stage = (SDL_GPUShaderStage)stage,
        .num_samplers = samplers,
        .num_uniform_buffers = uniform_buffers,
    };
    SDL_ClearError();
    SDL_GPUShader *shader = SDL_CreateGPUShader(device, &info);
    /* The Metal backend logs compile errors without setting SDL_GetError. */
    if (!shader && *SDL_GetError() == '\0') SDL_SetError("shader failed to compile; see the log");
    return shader;
}

SDL_GPUGraphicsPipeline *bsdl_create_pipeline(SDL_GPUDevice *device, SDL_GPUShader *vertex,
                                              SDL_GPUShader *fragment, uint32_t color_format,
                                              uint32_t vertex_stride,
                                              const bsdl_vertex_attribute *attributes,
                                              size_t attribute_count) {
    if (attribute_count > BSDL_MAX_ATTRIBUTES) {
        SDL_SetError("too many vertex attributes");
        return NULL;
    }
    SDL_GPUVertexAttribute attrs[BSDL_MAX_ATTRIBUTES] = {0};
    for (size_t i = 0; i < attribute_count; i++) {
        attrs[i].location = attributes[i].location;
        attrs[i].format = (SDL_GPUVertexElementFormat)attributes[i].format;
        attrs[i].offset = attributes[i].offset;
    }
    SDL_GPUVertexBufferDescription buffer = {
        .pitch = vertex_stride,
        .input_rate = SDL_GPU_VERTEXINPUTRATE_VERTEX,
    };
    SDL_GPUColorTargetDescription target = {.format = (SDL_GPUTextureFormat)color_format};
    SDL_GPUGraphicsPipelineCreateInfo info = {
        .vertex_shader = vertex,
        .fragment_shader = fragment,
        .primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST,
        .vertex_input_state =
            {
                .vertex_buffer_descriptions = &buffer,
                .num_vertex_buffers = attribute_count > 0 ? 1 : 0,
                .vertex_attributes = attrs,
                .num_vertex_attributes = (uint32_t)attribute_count,
            },
        .target_info = {.color_target_descriptions = &target, .num_color_targets = 1},
    };
    return SDL_CreateGPUGraphicsPipeline(device, &info);
}

SDL_GPUBuffer *bsdl_create_buffer(SDL_GPUDevice *device, uint32_t usage, uint32_t size) {
    SDL_GPUBufferCreateInfo info = {.usage = usage, .size = size};
    return SDL_CreateGPUBuffer(device, &info);
}

SDL_GPUTexture *bsdl_create_target_texture(SDL_GPUDevice *device, uint32_t format, uint32_t width,
                                           uint32_t height) {
    SDL_GPUTextureCreateInfo info = {
        .type = SDL_GPU_TEXTURETYPE_2D,
        .format = (SDL_GPUTextureFormat)format,
        .usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER,
        .width = width,
        .height = height,
        .layer_count_or_depth = 1,
        .num_levels = 1,
    };
    return SDL_CreateGPUTexture(device, &info);
}

/* Copies `count` floats to the start of `buffer` through a temporary transfer buffer. */
bool bsdl_upload_floats(SDL_GPUDevice *device, SDL_GPUBuffer *buffer, const float *data,
                        size_t count) {
    if (count == 0) return true;
    if (count > UINT32_MAX / sizeof(float)) return SDL_SetError("upload is too large");
    uint32_t size = (uint32_t)(count * sizeof(float));
    SDL_GPUTransferBufferCreateInfo info = {
        .usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD,
        .size = size,
    };
    SDL_GPUTransferBuffer *transfer = SDL_CreateGPUTransferBuffer(device, &info);
    if (!transfer) return false;
    bool ok = false;
    void *mapped = SDL_MapGPUTransferBuffer(device, transfer, false);
    if (mapped) {
        memcpy(mapped, data, size);
        SDL_UnmapGPUTransferBuffer(device, transfer);
        SDL_GPUCommandBuffer *cmd = SDL_AcquireGPUCommandBuffer(device);
        if (cmd) {
            SDL_GPUCopyPass *pass = SDL_BeginGPUCopyPass(cmd);
            SDL_GPUTransferBufferLocation src = {.transfer_buffer = transfer};
            SDL_GPUBufferRegion dst = {.buffer = buffer, .size = size};
            SDL_UploadToGPUBuffer(pass, &src, &dst, false);
            SDL_EndGPUCopyPass(pass);
            ok = SDL_SubmitGPUCommandBuffer(cmd);
        }
    }
    SDL_ReleaseGPUTransferBuffer(device, transfer);
    return ok;
}

/* Waits for the GPU, then copies a 4-byte-per-pixel texture into `out`. */
bool bsdl_read_pixels(SDL_GPUDevice *device, SDL_GPUTexture *texture, uint32_t width,
                      uint32_t height, uint8_t *out, size_t out_size) {
    uint64_t size = (uint64_t)width * height * 4;
    if (size > UINT32_MAX || out_size != size) return SDL_SetError("wrong pixel buffer size");
    SDL_GPUTransferBufferCreateInfo info = {
        .usage = SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD,
        .size = (uint32_t)size,
    };
    SDL_GPUTransferBuffer *transfer = SDL_CreateGPUTransferBuffer(device, &info);
    if (!transfer) return false;
    bool ok = false;
    SDL_GPUCommandBuffer *cmd = SDL_AcquireGPUCommandBuffer(device);
    if (cmd) {
        SDL_GPUCopyPass *pass = SDL_BeginGPUCopyPass(cmd);
        SDL_GPUTextureRegion src = {.texture = texture, .w = width, .h = height, .d = 1};
        SDL_GPUTextureTransferInfo dst = {.transfer_buffer = transfer};
        SDL_DownloadFromGPUTexture(pass, &src, &dst);
        SDL_EndGPUCopyPass(pass);
        SDL_GPUFence *fence = SDL_SubmitGPUCommandBufferAndAcquireFence(cmd);
        if (fence) {
            if (SDL_WaitForGPUFences(device, true, &fence, 1)) {
                void *mapped = SDL_MapGPUTransferBuffer(device, transfer, false);
                if (mapped) {
                    memcpy(out, mapped, (size_t)size);
                    SDL_UnmapGPUTransferBuffer(device, transfer);
                    ok = true;
                }
            }
            SDL_ReleaseGPUFence(device, fence);
        }
    }
    SDL_ReleaseGPUTransferBuffer(device, transfer);
    return ok;
}

/* `*out` stays NULL when the window has no image to draw into, such as while minimized. */
bool bsdl_acquire_swapchain(SDL_GPUCommandBuffer *cmd, SDL_Window *window, uint64_t *out) {
    SDL_GPUTexture *texture = NULL;
    if (!SDL_WaitAndAcquireGPUSwapchainTexture(cmd, window, &texture, NULL, NULL)) return false;
    *out = (uint64_t)(uintptr_t)texture;
    return true;
}

SDL_GPURenderPass *bsdl_begin_render_pass(SDL_GPUCommandBuffer *cmd, uint64_t texture, float r,
                                          float g, float b, float a) {
    SDL_GPUColorTargetInfo target = {
        .texture = (SDL_GPUTexture *)(uintptr_t)texture,
        .clear_color = {r, g, b, a},
        .load_op = SDL_GPU_LOADOP_CLEAR,
        .store_op = SDL_GPU_STOREOP_STORE,
    };
    return SDL_BeginGPURenderPass(cmd, &target, 1, NULL);
}

void bsdl_bind_vertex_buffer(SDL_GPURenderPass *pass, SDL_GPUBuffer *buffer) {
    SDL_GPUBufferBinding binding = {.buffer = buffer};
    SDL_BindGPUVertexBuffers(pass, 0, &binding, 1);
}

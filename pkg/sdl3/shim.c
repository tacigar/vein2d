/* Flattens the SDL calls whose arguments are nested or pointer-carrying structs, which Blood's
 * `extern service` cannot express. Everything else binds to SDL directly from sdl3.blood. */
#include <SDL3/SDL.h>
#include <string.h>

/* Mirrors `RawEvent` in sdl3.blood. */
typedef struct {
    uint32_t kind;
    uint32_t key;
    uint32_t button;
    float x;
    float y;
} bsdl_event;

/* Mirrors `VertexAttribute` in sdl3.blood. */
typedef struct {
    uint32_t location;
    uint32_t format;
    uint32_t offset;
} bsdl_vertex_attribute;

/* Mirrors `Region` in sdl3.blood. */
typedef struct {
    uint64_t texture;
    uint32_t x;
    uint32_t y;
    uint32_t width;
    uint32_t height;
    uint32_t offset;
} bsdl_region;

#define BSDL_MAX_ATTRIBUTES 16
#define BSDL_MAX_TEXTURES 16

/* 0 when SDL doesn't know the refresh rate. */
float bsdl_refresh_rate(SDL_Window *window) {
    const SDL_DisplayMode *mode = SDL_GetCurrentDisplayMode(SDL_GetDisplayForWindow(window));
    return mode ? mode->refresh_rate : 0.0f;
}

bool bsdl_poll_event(bsdl_event *out) {
    SDL_Event e;
    if (!SDL_PollEvent(&e)) return false;
    *out = (bsdl_event){.kind = e.type};
    switch (e.type) {
    case SDL_EVENT_KEY_DOWN:
    case SDL_EVENT_KEY_UP:
        out->key = e.key.key;
        break;
    case SDL_EVENT_MOUSE_MOTION:
        out->x = e.motion.x;
        out->y = e.motion.y;
        break;
    case SDL_EVENT_MOUSE_BUTTON_DOWN:
    case SDL_EVENT_MOUSE_BUTTON_UP:
        out->button = e.button.button;
        out->x = e.button.x;
        out->y = e.button.y;
        break;
    case SDL_EVENT_MOUSE_WHEEL:
        out->x = e.wheel.x;
        out->y = e.wheel.y;
        break;
#if SDL_VERSION_ATLEAST(3, 4, 0)
    case SDL_EVENT_PINCH_UPDATE:
        out->x = e.pinch.scale;
        break;
#endif
    }
    return true;
}

SDL_GPUShader *bsdl_create_shader(SDL_GPUDevice *device, const uint8_t *code, size_t code_size,
                                  const char *entry, uint32_t format, uint32_t stage,
                                  uint32_t samplers, uint32_t uniform_buffers,
                                  uint32_t storage_buffers) {
    SDL_GPUShaderCreateInfo info = {
        .code = code,
        .code_size = code_size,
        .entrypoint = entry,
        .format = format,
        .stage = (SDL_GPUShaderStage)stage,
        .num_samplers = samplers,
        .num_uniform_buffers = uniform_buffers,
        .num_storage_buffers = storage_buffers,
    };
    SDL_ClearError();
    SDL_GPUShader *shader = SDL_CreateGPUShader(device, &info);
    /* The Metal backend logs compile errors without setting SDL_GetError. */
    if (!shader && *SDL_GetError() == '\0') SDL_SetError("shader failed to compile; see the log");
    return shader;
}

SDL_GPUGraphicsPipeline *bsdl_create_pipeline(SDL_GPUDevice *device, SDL_GPUShader *vertex,
                                              SDL_GPUShader *fragment, uint32_t color_format,
                                              uint32_t vertex_stride, bool per_instance,
                                              bool blend, bool strip,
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
        .input_rate =
            per_instance ? SDL_GPU_VERTEXINPUTRATE_INSTANCE : SDL_GPU_VERTEXINPUTRATE_VERTEX,
    };
    /* "Over" blending for colors that are already multiplied by their alpha. */
    SDL_GPUColorTargetDescription target = {
        .format = (SDL_GPUTextureFormat)color_format,
        .blend_state =
            {
                .enable_blend = blend,
                .src_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE,
                .dst_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE_MINUS_SRC_ALPHA,
                .color_blend_op = SDL_GPU_BLENDOP_ADD,
                .src_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE,
                .dst_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE_MINUS_SRC_ALPHA,
                .alpha_blend_op = SDL_GPU_BLENDOP_ADD,
            },
    };
    SDL_GPUGraphicsPipelineCreateInfo info = {
        .vertex_shader = vertex,
        .fragment_shader = fragment,
        .primitive_type =
            strip ? SDL_GPU_PRIMITIVETYPE_TRIANGLESTRIP : SDL_GPU_PRIMITIVETYPE_TRIANGLELIST,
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

/* SDL makes mipmaps by rendering, so a texture with more than one level is a target too. */
SDL_GPUTexture *bsdl_create_texture(SDL_GPUDevice *device, uint32_t width, uint32_t height,
                                    uint32_t levels, bool target) {
    SDL_GPUTextureCreateInfo info = {
        .type = SDL_GPU_TEXTURETYPE_2D,
        .format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM,
        .usage = SDL_GPU_TEXTUREUSAGE_SAMPLER | (levels > 1 || target ? SDL_GPU_TEXTUREUSAGE_COLOR_TARGET : 0),
        .width = width,
        .height = height,
        .layer_count_or_depth = 1,
        .num_levels = levels,
    };
    return SDL_CreateGPUTexture(device, &info);
}

/* Replaces a rectangle of RGBA pixels. The caller checks that it fits and that `size` matches. */
bool bsdl_update_texture(SDL_GPUDevice *device, SDL_GPUTexture *texture, uint32_t x, uint32_t y,
                         uint32_t width, uint32_t height, const uint8_t *pixels, size_t size) {
    SDL_GPUTransferBufferCreateInfo transfer_info = {
        .usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD,
        .size = (uint32_t)size,
    };
    bool ok = false;
    SDL_GPUTransferBuffer *transfer = SDL_CreateGPUTransferBuffer(device, &transfer_info);
    void *mapped = transfer ? SDL_MapGPUTransferBuffer(device, transfer, false) : NULL;
    if (mapped) {
        memcpy(mapped, pixels, size);
        SDL_UnmapGPUTransferBuffer(device, transfer);
        SDL_GPUCommandBuffer *cmd = SDL_AcquireGPUCommandBuffer(device);
        if (cmd) {
            SDL_GPUCopyPass *pass = SDL_BeginGPUCopyPass(cmd);
            SDL_GPUTextureTransferInfo src = {.transfer_buffer = transfer};
            SDL_GPUTextureRegion dst = {
                .texture = texture, .x = x, .y = y, .w = width, .h = height, .d = 1};
            SDL_UploadToGPUTexture(pass, &src, &dst, false);
            SDL_EndGPUCopyPass(pass);
            ok = SDL_SubmitGPUCommandBuffer(cmd);
        }
    }
    if (transfer) SDL_ReleaseGPUTransferBuffer(device, transfer);
    return ok;
}

/* Records clearing the texture's full size to transparent. */
bool bsdl_clear_texture(SDL_GPUCommandBuffer *cmd, uint64_t texture) {
    SDL_GPUColorTargetInfo target = {
        .texture = (SDL_GPUTexture *)(uintptr_t)texture,
        .load_op = SDL_GPU_LOADOP_CLEAR,
        .store_op = SDL_GPU_STOREOP_STORE,
    };
    SDL_GPURenderPass *pass = SDL_BeginGPURenderPass(cmd, &target, 1, NULL);
    if (!pass) return false;
    SDL_EndGPURenderPass(pass);
    return true;
}

/* Records copying every region's pixels, which start at its offset in `pixels`. The caller checks
 * the regions. */
bool bsdl_upload_regions(SDL_GPUCommandBuffer *cmd, SDL_GPUDevice *device,
                         const bsdl_region *regions, size_t count, const uint8_t *pixels,
                         size_t size) {
    SDL_GPUTransferBufferCreateInfo info = {
        .usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD,
        .size = (uint32_t)size,
    };
    SDL_GPUTransferBuffer *transfer = SDL_CreateGPUTransferBuffer(device, &info);
    if (!transfer) return false;
    void *mapped = SDL_MapGPUTransferBuffer(device, transfer, false);
    if (mapped) {
        memcpy(mapped, pixels, size);
        SDL_UnmapGPUTransferBuffer(device, transfer);
        SDL_GPUCopyPass *pass = SDL_BeginGPUCopyPass(cmd);
        for (size_t i = 0; i < count; i++) {
            SDL_GPUTextureTransferInfo src = {.transfer_buffer = transfer,
                                              .offset = regions[i].offset};
            SDL_GPUTextureRegion dst = {.texture = (SDL_GPUTexture *)(uintptr_t)regions[i].texture,
                                        .x = regions[i].x,
                                        .y = regions[i].y,
                                        .w = regions[i].width,
                                        .h = regions[i].height,
                                        .d = 1};
            SDL_UploadToGPUTexture(pass, &src, &dst, false);
        }
        SDL_EndGPUCopyPass(pass);
    }
    SDL_ReleaseGPUTransferBuffer(device, transfer);
    return mapped != NULL;
}

SDL_GPUSampler *bsdl_create_sampler(SDL_GPUDevice *device, bool linear) {
    SDL_GPUFilter filter = linear ? SDL_GPU_FILTER_LINEAR : SDL_GPU_FILTER_NEAREST;
    SDL_GPUSamplerCreateInfo info = {
        .min_filter = filter,
        .mag_filter = filter,
        .mipmap_mode =
            linear ? SDL_GPU_SAMPLERMIPMAPMODE_LINEAR : SDL_GPU_SAMPLERMIPMAPMODE_NEAREST,
        .max_lod = linear ? 1000.0f : 0.0f,
        .address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE,
        .address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE,
        .address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE,
    };
    return SDL_CreateGPUSampler(device, &info);
}

SDL_GPUTransferBuffer *bsdl_create_upload_buffer(SDL_GPUDevice *device, uint32_t size) {
    SDL_GPUTransferBufferCreateInfo info = {
        .usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD,
        .size = size,
    };
    return SDL_CreateGPUTransferBuffer(device, &info);
}

/* Records a copy of `data` into `buffer`. Both buffers cycle, so frames that the GPU is still
 * drawing keep their old contents. The caller checks that `count` floats fit. */
bool bsdl_stream_floats(SDL_GPUCommandBuffer *cmd, SDL_GPUDevice *device, uint64_t transfer,
                        uint64_t buffer, const float *data, size_t count) {
    SDL_GPUTransferBuffer *staging = (SDL_GPUTransferBuffer *)(uintptr_t)transfer;
    uint32_t size = (uint32_t)(count * sizeof(float));
    void *mapped = SDL_MapGPUTransferBuffer(device, staging, true);
    if (!mapped) return false;
    memcpy(mapped, data, size);
    SDL_UnmapGPUTransferBuffer(device, staging);
    SDL_GPUCopyPass *pass = SDL_BeginGPUCopyPass(cmd);
    SDL_GPUTransferBufferLocation src = {.transfer_buffer = staging};
    SDL_GPUBufferRegion dst = {.buffer = (SDL_GPUBuffer *)(uintptr_t)buffer, .size = size};
    SDL_UploadToGPUBuffer(pass, &src, &dst, true);
    SDL_EndGPUCopyPass(pass);
    return true;
}

void bsdl_push_vertex_uniforms(SDL_GPUCommandBuffer *cmd, const float *data, size_t count) {
    SDL_PushGPUVertexUniformData(cmd, 0, data, (uint32_t)(count * sizeof(float)));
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
bool bsdl_acquire_swapchain(SDL_GPUCommandBuffer *cmd, SDL_Window *window, uint64_t *out,
                            uint32_t *width, uint32_t *height) {
    SDL_GPUTexture *texture = NULL;
    if (!SDL_WaitAndAcquireGPUSwapchainTexture(cmd, window, &texture, width, height)) return false;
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

void bsdl_bind_vertex_buffer(SDL_GPURenderPass *pass, uint64_t buffer) {
    SDL_GPUBufferBinding binding = {.buffer = (SDL_GPUBuffer *)(uintptr_t)buffer};
    SDL_BindGPUVertexBuffers(pass, 0, &binding, 1);
}

void bsdl_bind_fragment_storage(SDL_GPURenderPass *pass, uint64_t buffer) {
    SDL_GPUBuffer *storage = (SDL_GPUBuffer *)(uintptr_t)buffer;
    SDL_BindGPUFragmentStorageBuffers(pass, 0, &storage, 1);
}

/* Binds one sampler with each of the textures, from slot 0. */
void bsdl_bind_textures(SDL_GPURenderPass *pass, const uint64_t *textures, size_t count,
                        SDL_GPUSampler *sampler) {
    SDL_GPUTextureSamplerBinding bindings[BSDL_MAX_TEXTURES];
    if (count > BSDL_MAX_TEXTURES) count = BSDL_MAX_TEXTURES;
    for (size_t i = 0; i < count; i++) {
        bindings[i].texture = (SDL_GPUTexture *)(uintptr_t)textures[i];
        bindings[i].sampler = sampler;
    }
    SDL_BindGPUFragmentSamplers(pass, 0, bindings, (uint32_t)count);
}

/* Opens the default output. 0 on failure. */
uint32_t bsdl_open_speaker(void) {
    if (!SDL_InitSubSystem(SDL_INIT_AUDIO)) return 0;
    return SDL_OpenAudioDevice(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, NULL);
}

/* A stream of mono float samples that plays on the device. 0 on failure. */
uint64_t bsdl_create_voice(uint32_t device, int32_t rate) {
    SDL_AudioSpec spec = {.format = SDL_AUDIO_F32, .channels = 1, .freq = rate};
    SDL_AudioStream *stream = SDL_CreateAudioStream(&spec, &spec);
    if (stream && !SDL_BindAudioStream(device, stream)) {
        SDL_DestroyAudioStream(stream);
        stream = NULL;
    }
    return (uint64_t)(uintptr_t)stream;
}

/* How many bytes the voice hasn't played yet. */
int32_t bsdl_voice_queued(uint64_t voice) {
    return SDL_GetAudioStreamQueued((SDL_AudioStream *)(uintptr_t)voice);
}

/* Replaces whatever the voice is playing. */
bool bsdl_play(uint64_t voice, const float *samples, size_t count, float volume, float pitch) {
    SDL_AudioStream *stream = (SDL_AudioStream *)(uintptr_t)voice;
    if (count > INT32_MAX / sizeof(float)) return SDL_SetError("the sound is too long");
    return SDL_ClearAudioStream(stream) && SDL_SetAudioStreamGain(stream, volume) &&
           SDL_SetAudioStreamFrequencyRatio(stream, pitch) &&
           SDL_PutAudioStreamData(stream, samples, (int)(count * sizeof(float))) &&
           SDL_FlushAudioStream(stream);
}

/* Decodes a WAV file and converts it. Hand the result to bsdl_take_samples. 0 on failure. */
uint64_t bsdl_decode_wav(const uint8_t *file, size_t size, int32_t channels, int32_t rate,
                         int32_t *count) {
    SDL_AudioSpec from, to = {.format = SDL_AUDIO_F32, .channels = channels, .freq = rate};
    uint8_t *raw = NULL, *out = NULL;
    uint32_t raw_size = 0;
    int out_size = 0;
    if (!SDL_LoadWAV_IO(SDL_IOFromConstMem(file, size), true, &from, &raw, &raw_size)) return 0;
    bool ok = raw_size <= INT32_MAX
                  ? SDL_ConvertAudioSamples(&from, raw, (int)raw_size, &to, &out, &out_size)
                  : SDL_SetError("the sound is too long");
    SDL_free(raw);
    if (!ok) return 0;
    *count = out_size / (int32_t)sizeof(float);
    return (uint64_t)(uintptr_t)out;
}

/* Copies decoded samples out and frees them. */
void bsdl_take_samples(uint64_t decoded, float *out, size_t count) {
    float *samples = (float *)(uintptr_t)decoded;
    if (count) memcpy(out, samples, count * sizeof(float));
    SDL_free(samples);
}

typedef struct {
    SDL_AudioStream *stream;
    uint8_t *data;
    size_t size;
    size_t at;
} bsdl_music;

/* Runs on SDL's audio thread, with the stream locked. */
static void SDLCALL bsdl_feed_music(void *userdata, SDL_AudioStream *stream, int needed, int total) {
    bsdl_music *music = userdata;
    (void)total;
    while (needed > 0) {
        size_t part = music->size - music->at;
        if (part > (size_t)needed) part = (size_t)needed;
        if (!SDL_PutAudioStreamData(stream, music->data + music->at, (int)part)) return;
        music->at = (music->at + part) % music->size;
        needed -= (int)part;
    }
}

void bsdl_stop_music(uint64_t handle) {
    bsdl_music *music = (bsdl_music *)(uintptr_t)handle;
    if (!music) return;
    if (music->stream) {
        /* Waits for a call that is under way, so that nothing reads the data any more. */
        SDL_SetAudioStreamGetCallback(music->stream, NULL, NULL);
        SDL_DestroyAudioStream(music->stream);
    }
    SDL_free(music->data);
    SDL_free(music);
}

/* Repeats a copy of the samples, which hold whole frames, until bsdl_stop_music. 0 on failure. */
uint64_t bsdl_start_music(uint32_t device, const float *samples, size_t count, int32_t channels,
                          int32_t rate, float volume, float pitch) {
    SDL_AudioSpec spec = {.format = SDL_AUDIO_F32, .channels = channels, .freq = rate};
    bsdl_music *music = SDL_calloc(1, sizeof(*music));
    if (!music) return 0;
    music->size = count * sizeof(float);
    music->data = SDL_malloc(music->size);
    music->stream = SDL_CreateAudioStream(&spec, &spec);
    if (music->data) memcpy(music->data, samples, music->size);
    if (!music->data || !music->stream || !SDL_SetAudioStreamGain(music->stream, volume) ||
        !SDL_SetAudioStreamFrequencyRatio(music->stream, pitch) ||
        !SDL_SetAudioStreamGetCallback(music->stream, bsdl_feed_music, music) ||
        !SDL_BindAudioStream(device, music->stream)) {
        bsdl_stop_music((uint64_t)(uintptr_t)music);
        return 0;
    }
    return (uint64_t)(uintptr_t)music;
}

bool bsdl_set_music_volume(uint64_t handle, float volume) {
    return SDL_SetAudioStreamGain(((bsdl_music *)(uintptr_t)handle)->stream, volume);
}

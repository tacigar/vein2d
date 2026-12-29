/* A font handle is a CFMutableArray of CTFonts. Entry 0 is the font that was opened; shaping appends
 * the fonts that CoreText substitutes for characters the first one lacks. */
#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <CoreText/CoreText.h>
#include <math.h>

/* Mirrors `Glyph` in coretext.blood. */
typedef struct {
    uint32_t font;
    uint32_t id;
    float x;
    float y;
} bct_glyph;

/* Mirrors `Metrics` in coretext.blood. */
typedef struct {
    float ascent;
    float descent;
    float leading;
} bct_metrics;

/* Mirrors `Box` in coretext.blood. */
typedef struct {
    int32_t left;
    int32_t top;
    uint32_t width;
    uint32_t height;
} bct_box;

/* Mirrors `Piece` in coretext.blood. */
typedef struct {
    uint64_t start;
    uint64_t end;
} bct_piece;

static CFMutableArrayRef wrap(CTFontRef font) {
    if (!font) return NULL;
    CFMutableArrayRef fonts = CFArrayCreateMutable(NULL, 0, &kCFTypeArrayCallBacks);
    if (fonts) CFArrayAppendValue(fonts, font);
    CFRelease(font);
    return fonts;
}

CFMutableArrayRef bct_open_system(float size) {
    return wrap(CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, size, NULL));
}

CFMutableArrayRef bct_open_named(const uint8_t *name, size_t length, float size) {
    CFStringRef string = CFStringCreateWithBytes(NULL, name, (CFIndex)length, kCFStringEncodingUTF8, false);
    if (!string) return NULL;
    CTFontRef font = CTFontCreateWithName(string, size, NULL);
    CFRelease(string);
    return wrap(font);
}

CFMutableArrayRef bct_open_data(const uint8_t *bytes, size_t length, float size) {
    CFDataRef data = CFDataCreate(NULL, bytes, (CFIndex)length);
    if (!data) return NULL;
    CTFontDescriptorRef descriptor = CTFontManagerCreateFontDescriptorFromData(data);
    CFRelease(data);
    if (!descriptor) return NULL;
    CTFontRef font = CTFontCreateWithFontDescriptor(descriptor, size, NULL);
    CFRelease(descriptor);
    return wrap(font);
}

void bct_close(CFMutableArrayRef fonts) { CFRelease(fonts); }

void bct_metrics_of(CFMutableArrayRef fonts, bct_metrics *out) {
    CTFontRef font = CFArrayGetValueAtIndex(fonts, 0);
    out->ascent = (float)CTFontGetAscent(font);
    out->descent = (float)CTFontGetDescent(font);
    out->leading = (float)CTFontGetLeading(font);
}

static uint32_t font_index(CFMutableArrayRef fonts, CTFontRef font) {
    CFIndex count = CFArrayGetCount(fonts);
    CFIndex at = CFArrayGetFirstIndexOfValue(fonts, CFRangeMake(0, count), font);
    if (at != kCFNotFound) return (uint32_t)at;
    CFArrayAppendValue(fonts, font);
    return (uint32_t)count;
}

/* NULL if the text isn't UTF-8. */
static CFAttributedStringRef attributed_text(CFMutableArrayRef fonts, const uint8_t *text,
                                             size_t length) {
    CFStringRef string =
        CFStringCreateWithBytes(NULL, text, (CFIndex)length, kCFStringEncodingUTF8, false);
    if (!string) return NULL;
    const void *keys[] = {kCTFontAttributeName};
    const void *values[] = {CFArrayGetValueAtIndex(fonts, 0)};
    CFDictionaryRef attributes = CFDictionaryCreate(
        NULL, keys, values, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFAttributedStringRef attributed =
        attributes ? CFAttributedStringCreate(NULL, string, attributes) : NULL;
    if (attributes) CFRelease(attributes);
    CFRelease(string);
    return attributed;
}

/* Splits the text into lines at most `width` wide, as byte ranges without the spaces at a break.
 * Writes up to `capacity` of them and returns how many there are, or -1 on failure. */
int64_t bct_break(CFMutableArrayRef fonts, const uint8_t *text, size_t length, float width,
                  bct_piece *out, size_t capacity) {
    CFAttributedStringRef attributed = attributed_text(fonts, text, length);
    if (!attributed) return -1;
    CTTypesetterRef typesetter = CTTypesetterCreateWithAttributedString(attributed);
    int64_t total = -1;
    if (typesetter) {
        total = 0;
        CFStringRef string = CFAttributedStringGetString(attributed);
        CFCharacterSetRef spaces = CFCharacterSetGetPredefined(kCFCharacterSetWhitespace);
        CFIndex units = CFStringGetLength(string);
        /* CoreText counts UTF-16 units; `byte` follows `at` through the UTF-8. */
        CFIndex at = 0;
        size_t byte = 0;
        while (at < units) {
            CFIndex next = at + CTTypesetterSuggestLineBreak(typesetter, at, width);
            if (next <= at) {
                /* Not even one character fits. */
                CFRange whole = CFStringGetRangeOfComposedCharactersAtIndex(string, at);
                next = whole.location + whole.length;
            }
            if (next > units) next = units;
            CFIndex shown = next;
            if (next < units) {
                while (shown > at && CFCharacterSetIsCharacterMember(
                                         spaces, CFStringGetCharacterAtIndex(string, shown - 1)))
                    shown--;
            }
            bct_piece piece = {byte, byte};
            while (at < next) {
                uint8_t lead = text[byte];
                byte += lead < 0x80 ? 1 : lead < 0xE0 ? 2 : lead < 0xF0 ? 3 : 4;
                at += lead < 0xF0 ? 1 : 2;
                if (at <= shown) piece.end = byte;
            }
            if ((size_t)total < capacity) out[total] = piece;
            total++;
        }
        CFRelease(typesetter);
    }
    CFRelease(attributed);
    return total;
}

/* Writes up to `capacity` glyphs and returns how many the line has, or -1 on failure. */
int64_t bct_shape(CFMutableArrayRef fonts, const uint8_t *text, size_t length, bct_glyph *out,
                  size_t capacity, float *width) {
    *width = 0;
    int64_t total = -1;
    CFAttributedStringRef attributed = attributed_text(fonts, text, length);
    CTLineRef line = attributed ? CTLineCreateWithAttributedString(attributed) : NULL;
    if (line) {
        total = 0;
        *width = (float)CTLineGetTypographicBounds(line, NULL, NULL, NULL);
        CFArrayRef runs = CTLineGetGlyphRuns(line);
        for (CFIndex r = 0; r < CFArrayGetCount(runs); r++) {
            CTRunRef run = CFArrayGetValueAtIndex(runs, r);
            CTFontRef font = CFDictionaryGetValue(CTRunGetAttributes(run), kCTFontAttributeName);
            uint32_t index = font_index(fonts, font);
            CFIndex count = CTRunGetGlyphCount(run);
            for (CFIndex i = 0; i < count; i++, total++) {
                if ((size_t)total >= capacity) continue;
                CGGlyph glyph;
                CGPoint position;
                CTRunGetGlyphs(run, CFRangeMake(i, 1), &glyph);
                CTRunGetPositions(run, CFRangeMake(i, 1), &position);
                out[total] = (bct_glyph){index, glyph, (float)position.x, (float)position.y};
            }
        }
        CFRelease(line);
    }
    if (attributed) CFRelease(attributed);
    return total;
}

/* The caller checks nothing: an unknown font index or an invisible glyph gives an empty box, and so
 * does an outline around a glyph with its own colors. `outline` pixels are added on every side
 * before everything is enlarged by `scale`. */
void bct_box_of(CFMutableArrayRef fonts, uint32_t font_at, uint32_t id, float outline, float scale,
                bct_box *out) {
    *out = (bct_box){0};
    if ((CFIndex)font_at >= CFArrayGetCount(fonts)) return;
    CTFontRef font = CFArrayGetValueAtIndex(fonts, font_at);
    if (outline > 0 && (CTFontGetSymbolicTraits(font) & kCTFontTraitColorGlyphs)) return;
    CGGlyph glyph = (CGGlyph)id;
    CGRect r = CTFontGetBoundingRectsForGlyphs(font, kCTFontOrientationHorizontal, &glyph, NULL, 1);
    if (CGRectIsNull(r) || r.size.width <= 0 || r.size.height <= 0) return;
    r = CGRectInset(r, -outline, -outline);
    r = CGRectApplyAffineTransform(r, CGAffineTransformMakeScale(scale, scale));
    /* One pixel of slack for antialiasing. */
    double left = floor(r.origin.x) - 1, right = ceil(r.origin.x + r.size.width) + 1;
    double bottom = floor(r.origin.y) - 1, top = ceil(r.origin.y + r.size.height) + 1;
    *out = (bct_box){(int32_t)left, (int32_t)top, (uint32_t)(right - left), (uint32_t)(top - bottom)};
}

/* Draws the glyph in white (or its own colors) as premultiplied RGBA, top row first. With an
 * outline, every edge moves out by that many pixels, with round corners. */
bool bct_draw(CFMutableArrayRef fonts, uint32_t font_at, uint32_t id, float outline,
              float scale, const bct_box *box, uint8_t *out, size_t size) {
    if ((CFIndex)font_at >= CFArrayGetCount(fonts)) return false;
    if (size != (size_t)box->width * box->height * 4) return false;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef context =
        CGBitmapContextCreate(out, box->width, box->height, 8, (size_t)box->width * 4, space,
                              (uint32_t)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    if (!context) return false;
    CGContextSetShouldSmoothFonts(context, false);
    CGContextSetRGBFillColor(context, 1, 1, 1, 1);
    if (outline > 0) {
        CGContextSetTextDrawingMode(context, kCGTextFillStroke);
        CGContextSetRGBStrokeColor(context, 1, 1, 1, 1);
        CGContextSetLineWidth(context, outline * 2);
        CGContextSetLineJoin(context, kCGLineJoinRound);
    }
    CGGlyph glyph = (CGGlyph)id;
    /* The same font enlarged, because a larger font would have other shapes and spacing. */
    CGContextTranslateCTM(context, -box->left, (double)box->height - box->top);
    CGContextScaleCTM(context, scale, scale);
    CGPoint at = CGPointZero;
    CTFontDrawGlyphs(CFArrayGetValueAtIndex(fonts, font_at), &glyph, &at, 1, context);
    CGContextRelease(context);
    return true;
}

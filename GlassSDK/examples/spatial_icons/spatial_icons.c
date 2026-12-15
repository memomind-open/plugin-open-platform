/* Port of lvgl-3d-preview/src/spatial_preview.c: Host LVGL, no private LVGL ABI. */
#include "../common/call_ui.h"
#include "spatial_motion.h"
#include "spatial_assets.h"
#include "spatial_3d.h"

/* Freestanding compiler-generated aggregate copies/clears. Volatile prevents
 * these small fallback loops from being lowered to recursive libc calls. */
#if defined(__riscv)
void *memcpy(void *dst, const void *src, size_t n)
{
    volatile unsigned char *d=dst;
    const volatile unsigned char *s=src;
    while (n--) *d++=*s++;
    return dst;
}
void *memset(void *dst, int value, size_t n)
{
    volatile unsigned char *d=dst;
    while (n--) *d++=(unsigned char)value;
    return dst;
}
#endif

#define MAX_ICON 144
#define ICON_BYTES (64 + MAX_ICON * MAX_ICON / 2)
#define SHADOW_WIDTH 108
#define SHADOW_HEIGHT 24
#define SHADOW_BYTES (64 + SHADOW_WIDTH * SHADOW_HEIGHT / 2)
#define RING_POINTS 25

static const char *const names[2][SP_COUNT] = {
    {"News", "Record", "Navigate", "Prompter", "Translate", "Music"},
    {"新闻", "录音", "导航", "提词", "翻译", "音乐"}
};
static const int16_t circle[24][2] = {
    {1024,0},{989,265},{887,512},{724,724},{512,887},{265,989},
    {0,1024},{-265,989},{-512,887},{-724,724},{-887,512},{-989,265},
    {-1024,0},{-989,-265},{-887,-512},{-724,-724},{-512,-887},{-265,-989},
    {0,-1024},{265,-989},{512,-887},{724,-724},{887,-512},{989,-265}
};
typedef struct {
    gm_plugin_lvgl_obj_t *image, *caption, *shadow;
    gm_plugin_lvgl_image_dsc_t descriptor;
    int angle, size, light;
    int shadow_width, shadow_height;
} sp_sprite_t;
static struct {
    const gm_plugin_host_api_t *host;
    const gm_plugin_lvgl_api_t *ui;
    gm_plugin_lvgl_obj_t *root, *pulse[2];
    gm_plugin_lvgl_point_t ring[2][RING_POINTS];
    sp_sprite_t sprites[SP_COUNT];
    sp_motion_t motion;
    int width, height, scale;
    uint32_t draw_ms;
    uint32_t locale_ms;
    unsigned language;
    bool text_dirty;
    bool started, suspended, dirty, image_error;
} scene;
static example_call_ui_t s_call_ui;
#define call_ui s_call_ui
_Alignas(4) static uint8_t pixels[SP_COUNT][ICON_BYTES];
_Alignas(4) static uint8_t shadow_pixels[SP_COUNT][SHADOW_BYTES];
static uint8_t decoded[SPATIAL_ART_SIZE*SPATIAL_ART_SIZE/2];

static unsigned read_language(void)
{
    char tag[GM_PLUGIN_LOCALE_TAG_MAX]={0};
    if (!(scene.host->capabilities & GM_PLUGIN_CAP_LOCALE) || !scene.host->locale_get ||
        scene.host->locale_get(tag)!=GM_PLUGIN_OK) return 0;
    return (tag[0]=='z' || tag[0]=='Z') && (tag[1]=='h' || tag[1]=='H') &&
        (tag[2]=='\0' || tag[2]=='-' || tag[2]=='_');
}

static int sx(int x) { return scene.width/2 + (x-300)*scene.scale/1024; }
static int sy(int y) { return scene.height/2 + (y-175)*scene.scale/1024; }
static int scale(int n) { int r=n*scene.scale/1024; return r > 0 ? r : 1; }
static void num(gm_plugin_lvgl_obj_t *obj, gm_plugin_lvgl_style_prop_t key, int value)
{ scene.ui->style_set(obj,key,gm_plugin_lvgl_style_number(value),0); }
static void color(gm_plugin_lvgl_obj_t *obj, gm_plugin_lvgl_style_prop_t key, uint8_t value)
{ scene.ui->style_set(obj,key,gm_plugin_lvgl_style_color(value),0); }
static void visible(gm_plugin_lvgl_obj_t *obj, bool show)
{
    if (show) scene.ui->obj_clear_flag(obj,GM_PLUGIN_LVGL_FLAG_HIDDEN);
    else scene.ui->obj_add_flag(obj,GM_PLUGIN_LVGL_FLAG_HIDDEN);
}
static void plain(gm_plugin_lvgl_obj_t *obj)
{
    num(obj,GM_PLUGIN_LVGL_STYLE_PAD_TOP,0); num(obj,GM_PLUGIN_LVGL_STYLE_PAD_BOTTOM,0);
    num(obj,GM_PLUGIN_LVGL_STYLE_PAD_LEFT,0); num(obj,GM_PLUGIN_LVGL_STYLE_PAD_RIGHT,0);
    num(obj,GM_PLUGIN_LVGL_STYLE_BORDER_WIDTH,0); num(obj,GM_PLUGIN_LVGL_STYLE_RADIUS,0);
    num(obj,GM_PLUGIN_LVGL_STYLE_BG_OPA,0);
    scene.ui->obj_clear_flag(obj,GM_PLUGIN_LVGL_FLAG_SCROLLABLE);
}
static bool decode(int icon)
{
    if (icon<0 || icon>=SPATIAL_TEXTURE_COUNT) return false;
    sp_geometry_icon=(unsigned)icon;
    unsigned n=(unsigned)icon;
    uint32_t pos=spatial_offsets[n], end=spatial_offsets[n+1], out=0;
    if (end > sizeof(spatial_art) || pos > end) return false;
    while (pos < end) {
        unsigned tag=spatial_art[pos++];
        unsigned count=(tag&127)+(tag&128 ? 3U : 1U);
        if (out+count > sizeof(decoded)) return false;
        if (tag&128) {
            if (pos+2>end) return false;
            unsigned distance=spatial_art[pos] | ((unsigned)spatial_art[pos+1]<<8);
            pos+=2;
            if (!distance || distance>out) return false;
            while (count--) { decoded[out]=decoded[out-distance]; out++; }
        } else {
            if (pos+count>end) return false;
            while (count--) decoded[out++]=spatial_art[pos++];
        }
    }
    return pos==end && out==sizeof(decoded);
}
static bool raster(int icon, int angle, int size, int light)
{
    sp_sprite_t *sprite=&scene.sprites[icon];
    if (sprite->angle==angle && sprite->size==size && sprite->light==light) return true;
    if (size < 1 || size > MAX_ICON || !decode(icon)) return false;
    uint8_t *dst=pixels[icon];
    for (int i=0;i<16;i++) {
        uint8_t v=(uint8_t)(i*17*light/15);
        dst[i*4]=v; dst[i*4+1]=v; dst[i*4+2]=v; dst[i*4+3]=i ? 255 : 0;
    }
    int stride=(size+1)/2;
    sp_render_3d(dst+64,size,angle,decoded);
    sprite->descriptor=(gm_plugin_lvgl_image_dsc_t){
        .struct_size=sizeof(gm_plugin_lvgl_image_dsc_t), .width=(uint16_t)size,
        .height=(uint16_t)size,.format=GM_PLUGIN_LVGL_IMAGE_INDEXED_4BIT,
        .data=dst,.data_size=(uint32_t)(64+stride*size)};
    if (sprite->image && scene.ui->image_set_source(sprite->image,&sprite->descriptor)!=GM_PLUGIN_OK)
        return false;
    sprite->angle=angle; sprite->size=size; sprite->light=light;
    return true;
}
static bool shadow_raster(int icon, int width, int height)
{
    sp_sprite_t *sprite=&scene.sprites[icon];
    if (sprite->shadow_width==width && sprite->shadow_height==height) return true;
    if (width<1 || width>SHADOW_WIDTH || height<1 || height>SHADOW_HEIGHT) return false;
    uint8_t *dst=shadow_pixels[icon];
    for (int i=0;i<16;i++) {
        dst[4*i]=dst[4*i+1]=dst[4*i+2]=(uint8_t)(i*17);
        dst[4*i+3]=i ? 255 : 0;
    }
    int stride=(width+1)/2;
    for (int i=0;i<stride*height;i++) dst[64+i]=0;
    for (int y=0;y<height;y++) {
        int dy=(2*y+1-height)*256/height;
        for (int x=0;x<width;x++) {
            int dx=(2*x+1-width)*256/width;
            int radius=dx*dx+dy*dy;
            if (radius>=65536) continue;
            int shade=1+(65536-radius)*4/65536;
            if (dy<0 && radius<52000) shade++;
            uint8_t *pixel=&dst[64+y*stride+x/2];
            if (x&1) *pixel|=(uint8_t)shade;
            else *pixel|=(uint8_t)(shade<<4);
        }
    }
    gm_plugin_lvgl_image_dsc_t descriptor={
        .struct_size=sizeof(gm_plugin_lvgl_image_dsc_t),.width=(uint16_t)width,
        .height=(uint16_t)height,.format=GM_PLUGIN_LVGL_IMAGE_INDEXED_4BIT,
        .data=dst,.data_size=(uint32_t)(64+stride*height)};
    if (sprite->shadow) {
        if (scene.ui->image_set_source(sprite->shadow,&descriptor)!=GM_PLUGIN_OK) return false;
    } else {
        sprite->shadow=scene.ui->image_create(scene.root,&descriptor);
        if (!sprite->shadow) return false;
    }
    sprite->shadow_width=width; sprite->shadow_height=height;
    return true;
}
static void render(void)
{
    if (scene.text_dirty) {
        for (int i=0;i<SP_COUNT;i++)
            scene.ui->label_set_text(scene.sprites[i].caption,names[scene.language][i]);
        scene.text_dirty=false;
    }
    for (int i=0;i<SP_COUNT;i++) {
        sp_pose_t p=sp_pose(&scene.motion,i);
        sp_sprite_t *sprite=&scene.sprites[i];
        visible(sprite->image,p.visible); visible(sprite->caption,p.visible);
        visible(sprite->shadow,p.visible);
        if (!p.visible) continue;
        int size=scale(p.size);
        if (!raster(i,p.angle,size,p.light)) { scene.image_error=true; return; }
        int x=sx(p.x), y=sy(p.y);
        scene.ui->obj_set_pos(sprite->image,x-size/2,y-size/2);
        scene.ui->obj_set_pos(sprite->caption,x-scale(60),y+size/2+scale(5));
        color(sprite->caption,GM_PLUGIN_LVGL_STYLE_TEXT_COLOR,(uint8_t)(p.light*17));
        int w=scale(p.size*3/4), h=scale(p.size/6);
        if (!shadow_raster(i,w,h)) { scene.image_error=true; return; }
        scene.ui->obj_set_pos(sprite->shadow,x-w/2,y+size/2+scale(36));
    }
    int p=sp_progress(&scene.motion);
    if (scene.motion.direction) p=p>SP_SLIDE ? (p-SP_SLIDE)*SP_END/(SP_END-SP_SLIDE) : 0;
    for (int r=0;r<2;r++) {
        int start=r ? 285 : 84;
        bool show=scene.motion.animating && p>start && p<SP_END;
        visible(scene.pulse[r],show);
        if (!show) continue;
        int t=(p-start)*SP_END/(SP_END-start), e=sp_ease(t);
        int rx=scale(sp_lerp(24,100-r*15,e)), ry=scale(sp_lerp(6,22-r*4,e));
        for (int k=0;k<RING_POINTS;k++) {
            scene.ring[r][k].x=sx(300)+rx*circle[k%24][0]/1024;
            scene.ring[r][k].y=sy(301)+ry*circle[k%24][1]/1024;
        }
        num(scene.pulse[r],GM_PLUGIN_LVGL_STYLE_LINE_OPA,(SP_END-t)*180/SP_END);
        scene.ui->line_set_points(scene.pulse[r],scene.ring[r],RING_POINTS);
    }
    scene.dirty=false;
}
static gm_plugin_lvgl_obj_t *label(const char *text, int x, int y, int w)
{
    gm_plugin_lvgl_obj_t *o=scene.ui->label_create(scene.root);
    if (!o) return NULL;
    plain(o); scene.ui->label_set_text(o,text);
    scene.ui->label_set_long_mode(o,GM_PLUGIN_LVGL_LABEL_CLIP);
    scene.ui->obj_set_pos(o,sx(x),sy(y)); scene.ui->obj_set_size(o,scale(w),scale(30));
    color(o,GM_PLUGIN_LVGL_STYLE_TEXT_COLOR,0xff);
    num(o,GM_PLUGIN_LVGL_STYLE_TEXT_ALIGN,GM_PLUGIN_LVGL_TEXT_ALIGN_CENTER);
    return o;
}
static gm_plugin_lvgl_obj_t *line(gm_plugin_lvgl_point_t *points, int n, uint8_t shade)
{
    gm_plugin_lvgl_obj_t *o=scene.ui->line_create(scene.root);
    if (!o) return NULL;
    plain(o); color(o,GM_PLUGIN_LVGL_STYLE_LINE_COLOR,shade);
    num(o,GM_PLUGIN_LVGL_STYLE_LINE_WIDTH,1);
    scene.ui->line_set_points(o,points,(uint16_t)n);
    return o;
}
static void stop(void *context)
{
    (void)context;
    scene.started=false;
    if (scene.root) scene.ui->obj_clean(scene.root);
    example_call_ui_stop(&call_ui);
    scene.root=NULL;
    scene.motion=(sp_motion_t){0};
    for (int i=0;i<SP_COUNT;i++) scene.sprites[i]=(sp_sprite_t){0};
}
static gm_plugin_result_t start(void *context)
{
    (void)context;
    if (scene.started) stop(NULL);
    gm_plugin_display_info_t info={0};
    gm_plugin_result_t result=scene.host->display_get_info(&info);
    if (result!=GM_PLUGIN_OK) return result;
    if (info.width<300 || info.height<175) return GM_PLUGIN_ENOTSUP;
    scene.width=info.width; scene.height=info.height;
    scene.scale=info.width*1024/600;
    if (info.height*1024/350 < scene.scale) scene.scale=info.height*1024/350;
    if (scene.scale>1024) scene.scale=1024; /* Fixed, bounded sprite storage. */
    scene.root=scene.ui->root_get();
    if (!scene.root) return GM_PLUGIN_ESTATE;
    result=example_call_ui_start(&call_ui);
    if (result!=GM_PLUGIN_OK) { stop(NULL); return result; }
    scene.ui->obj_clean(scene.root); plain(scene.root);
    color(scene.root,GM_PLUGIN_LVGL_STYLE_BG_COLOR,0); num(scene.root,GM_PLUGIN_LVGL_STYLE_BG_OPA,255);
    scene.motion=(sp_motion_t){0}; scene.suspended=false; scene.image_error=false;
    scene.draw_ms=0;
    scene.locale_ms=0; scene.language=read_language(); scene.text_dirty=false;
    for (int r=0;r<2;r++) {
        scene.pulse[r]=line(scene.ring[r],RING_POINTS,0x92);
        if (!scene.pulse[r]) goto failed;
    }
    for (int i=0;i<SP_COUNT;i++) {
        sp_sprite_t *s=&scene.sprites[i];
        *s=(sp_sprite_t){.angle=-1000};
        if (!shadow_raster(i,scale(58),scale(13))) goto failed;
    }
    for (int i=0;i<SP_COUNT;i++) {
        sp_sprite_t *s=&scene.sprites[i];
        /* Hidden icons need only a placeholder; render visible ones once. */
        if (!raster(i,0,1,10)) goto failed;
        s->image=scene.ui->image_create(scene.root,&s->descriptor);
        s->caption=label(names[scene.language][i],0,0,120);
        if (!s->image || !s->caption) goto failed;
    }
    scene.started=true; scene.dirty=true;
    sp_start(&scene.motion,0); render();
    if (scene.image_error) goto failed;
    return GM_PLUGIN_OK;
failed:
    stop(NULL);
    return GM_PLUGIN_ENOMEM;
}
static void loop(void *context, uint32_t ms)
{
    (void)context;
    if (!scene.started || scene.suspended) return;
    scene.locale_ms+=ms>1000 ? 1000 : ms;
    if (scene.locale_ms>=1000) {
        scene.locale_ms=0;
        unsigned language=read_language();
        if (language!=scene.language) {
            scene.language=language; scene.text_dirty=true; scene.dirty=true;
        }
    }
    bool animated=scene.motion.animating;
    sp_tick(&scene.motion,ms);
    scene.dirty=scene.dirty || animated || call_ui.redraw_pending;
    scene.draw_ms+=ms>100 ? 100 : ms;
    if (call_ui.active || !scene.dirty || scene.draw_ms<40) return;
    scene.draw_ms=0; call_ui.redraw_pending=false;
    render();
    if (scene.image_error) {
        if (scene.host->log) scene.host->log("Spatial Icons: image update failed");
        stop(NULL); scene.host->app_exit();
    }
}
static bool event(void *context, const gm_plugin_event_t *e)
{
    (void)context;
    if (!scene.started || scene.suspended || !e || e->type!=GM_PLUGIN_EVENT_BUTTON) return false;
    uint16_t b=e->data.button.button, a=e->data.button.action;
    if (b==GM_PLUGIN_BUTTON_PRIMARY) {
        if (a==GM_PLUGIN_BUTTON_ACTION_LONG || a==GM_PLUGIN_BUTTON_ACTION_VERY_LONG) {
            scene.host->app_exit(); return true;
        }
        if (a==GM_PLUGIN_BUTTON_ACTION_SINGLE) sp_shift(&scene.motion,1);
        else if (a==GM_PLUGIN_BUTTON_ACTION_DOUBLE) {
            if (!scene.motion.direction) sp_start(&scene.motion,0);
        } else return false;
    } else if (a==GM_PLUGIN_BUTTON_ACTION_TRIGGER) {
        if (b==GM_PLUGIN_BUTTON_LEFT || b==GM_PLUGIN_BUTTON_PAGE_UP) sp_shift(&scene.motion,-1);
        else if (b==GM_PLUGIN_BUTTON_RIGHT || b==GM_PLUGIN_BUTTON_PAGE_DOWN) sp_shift(&scene.motion,1);
        else if (b==GM_PLUGIN_BUTTON_BACK || b==GM_PLUGIN_BUTTON_HOME) {
            scene.host->app_exit(); return true;
        } else return false;
    } else return false;
    scene.dirty=true; return true;
}
static void suspend(void *context) { (void)context; scene.suspended=true; }
static void resume(void *context) { (void)context; scene.suspended=false; scene.draw_ms=0; scene.locale_ms=1000; scene.dirty=true; }

gm_plugin_result_t gm_plugin_entry(const gm_plugin_host_api_t *host, gm_plugin_descriptor_t *out)
{
    if (!host || !out || host->struct_size<GM_PLUGIN_HOST_API_MIN_SIZE ||
        out->struct_size<GM_PLUGIN_DESCRIPTOR_MIN_SIZE ||
        !GM_PLUGIN_VERSION_COMPATIBLE(host->abi_version,GM_PLUGIN_ABI_MIN_VERSION)) return GM_PLUGIN_EVERSION;
    if (!(host->capabilities & GM_PLUGIN_CAP_BUTTON)) return GM_PLUGIN_ENOTSUP;
    const gm_plugin_lvgl_api_t *ui=host->graphics.lvgl;
    if (!ui || ui->struct_size<GM_PLUGIN_LVGL_API_1_1_SIZE ||
        !GM_PLUGIN_VERSION_COMPATIBLE(ui->api_version,GM_PLUGIN_VERSION(1U,1U))) return GM_PLUGIN_ENOTSUP;
    if (!host->display_get_info || !host->app_exit || !ui->root_get || !ui->obj_create ||
        !ui->obj_clean || !ui->obj_set_pos || !ui->obj_set_size || !ui->style_set ||
        !ui->obj_add_flag || !ui->obj_clear_flag || !ui->label_create || !ui->label_set_text ||
        !ui->label_set_long_mode || !ui->line_create || !ui->line_set_points ||
        !ui->image_create || !ui->image_set_source) return GM_PLUGIN_ENOTSUP;
    scene.host=host; scene.ui=ui; call_ui.host=host;
    out->abi_version=GM_PLUGIN_ABI_MIN_VERSION; out->context=NULL;
    out->on_load=NULL; out->on_start=start; out->on_event=event; out->on_loop=loop;
    out->on_suspend=suspend; out->on_resume=resume; out->on_stop=stop; out->on_unload=stop;
    return GM_PLUGIN_OK;
}

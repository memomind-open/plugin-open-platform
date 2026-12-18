/* Compile once per example so these checks exercise the shipped entry/start,
 * loop/event and stop callbacks, including their actual framebuffer writers. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "gm_plugin_libc.h"
#include TEST_PLUGIN_SOURCE

static unsigned t_locks, t_sends, t_subscriptions, t_unsubscriptions;
static gm_plugin_result_t t_send_result = GM_PLUGIN_OK;
#ifdef TEST_READER
static uint8_t t_follow_ack[18];
static unsigned t_follow_acks;
static unsigned t_layout_calls, t_layout_at_ack, t_window_requests, t_windows_at_ack;
static uint8_t t_preview_ack[18];
static unsigned t_narration_toggles, t_image_requests;
static unsigned t_call_reports;
static uint8_t t_call_packet[7];
static unsigned t_locale_reports;
static uint8_t t_locale_packet[7];
static unsigned t_child_hides, t_child_shows;
static const char *t_reader_text;
#endif
#ifdef TEST_WEB
static uint8_t t_last_status[20];
/* The fixture tests frame handling; compression itself is a Host service. */
static int32_t t_decompress(const void *src, void *dst, int32_t n, int32_t capacity)
{
    if (n < 0 || n > capacity) return -1;
    memcpy(dst, src, (size_t)n);
    return n;
}
static const gm_plugin_lz4_extension_api_t t_lz4 = {.decompress_safe=t_decompress};
#endif
static bool t_active, t_hidden, t_old_firmware;
static unsigned char t_root, t_child, t_pixels[300 * 350];
static gm_plugin_system_event_callback_t t_callback;
static void *t_context;
static gm_plugin_lvgl_obj_t *t_root_get(void) { return (void *)&t_root; }
static gm_plugin_lvgl_obj_t *t_create(gm_plugin_lvgl_obj_t *parent)
{ assert(parent); return (void *)&t_child; }
static void t_object(gm_plugin_lvgl_obj_t *o) { (void)o; }
static void t_invalidate(const gm_plugin_lvgl_obj_t *o) { (void)o; }
static void t_pos(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_coord_t x, gm_plugin_lvgl_coord_t y)
{ (void)o; (void)x; (void)y; }
static void t_align(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_align_t a, gm_plugin_lvgl_coord_t x, gm_plugin_lvgl_coord_t y)
{ (void)o; (void)a; (void)x; (void)y; }
static void t_add(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_flag_t f)
{
    if (o == t_root_get() && (f & GM_PLUGIN_LVGL_FLAG_HIDDEN)) t_hidden = true;
#ifdef TEST_READER
    if (o != t_root_get() && (f & GM_PLUGIN_LVGL_FLAG_HIDDEN)) ++t_child_hides;
#endif
}
static void t_clear(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_flag_t f)
{
    if (o == t_root_get() && (f & GM_PLUGIN_LVGL_FLAG_HIDDEN)) t_hidden = false;
#ifdef TEST_READER
    if (o != t_root_get() && (f & GM_PLUGIN_LVGL_FLAG_HIDDEN)) ++t_child_shows;
#endif
}
static void t_text(gm_plugin_lvgl_obj_t *o, const char *v)
{
    (void)o; (void)v;
#ifdef TEST_READER
    if (strcmp(v, "全文")==0 || strcmp(v, "Full Text")==0) t_reader_text=v;
#endif
}
static void t_mode(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_label_mode_t v) { (void)o; (void)v; }
static void t_range(gm_plugin_lvgl_obj_t *o, int16_t a, int16_t b)
{ (void)o; (void)a; (void)b; }
static void t_value(gm_plugin_lvgl_obj_t *o, int16_t v) { (void)o; (void)v; }
static void t_style(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_style_prop_t p,
                    gm_plugin_lvgl_style_value_t v, gm_plugin_lvgl_selector_t s)
{ (void)o; (void)p; (void)v; (void)s; }
static void t_points(gm_plugin_lvgl_obj_t *o, const gm_plugin_lvgl_point_t *p, uint16_t n)
{ (void)o; (void)p; (void)n; }
static gm_plugin_lvgl_coord_t t_font(const gm_plugin_lvgl_font_t *f) { (void)f; return 20; }
static void t_measure(gm_plugin_lvgl_point_t *size, const char *s,
    const gm_plugin_lvgl_font_t *f, gm_plugin_lvgl_coord_t ls, gm_plugin_lvgl_coord_t line, gm_plugin_lvgl_coord_t w,
    gm_plugin_lvgl_text_flag_t flags)
{ (void)s; (void)f; (void)ls; (void)line; (void)w; (void)flags; size->x=80; size->y=20; }
static uint32_t t_next_line(const char *s, const gm_plugin_lvgl_font_t *f,
    gm_plugin_lvgl_coord_t ls, gm_plugin_lvgl_coord_t w, gm_plugin_lvgl_coord_t *used, gm_plugin_lvgl_text_flag_t flags)
{
#ifdef TEST_READER
    ++t_layout_calls;
#endif
    (void)f; (void)ls; (void)w; (void)flags; if (used) *used=80; return strlen(s);
}
static gm_plugin_lvgl_obj_t *t_image(gm_plugin_lvgl_obj_t *p, const gm_plugin_lvgl_image_dsc_t *s)
{ (void)s; return t_create(p); }
static gm_plugin_result_t t_source(gm_plugin_lvgl_obj_t *o, const gm_plugin_lvgl_image_dsc_t *s)
{ (void)o; (void)s; return GM_PLUGIN_OK; }
static gm_plugin_lvgl_obj_t *t_animation(gm_plugin_lvgl_obj_t *p,
    const gm_plugin_lvgl_image_dsc_t *const f[], uint16_t n, uint32_t d, uint16_t r)
{ (void)f; (void)n; (void)d; (void)r; return t_create(p); }
static gm_plugin_result_t t_frames(gm_plugin_lvgl_obj_t *o,
    const gm_plugin_lvgl_image_dsc_t *const f[], uint16_t n)
{ (void)o; (void)f; (void)n; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_duration(gm_plugin_lvgl_obj_t *o, uint32_t d)
{ (void)o; (void)d; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_repeat(gm_plugin_lvgl_obj_t *o, uint16_t r)
{ (void)o; (void)r; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_play(gm_plugin_lvgl_obj_t *o) { (void)o; return GM_PLUGIN_OK; }
static gm_plugin_lvgl_api_t t_ui = {
    .struct_size=sizeof(t_ui), .api_version=GM_PLUGIN_LVGL_API_VERSION,
    .root_get=t_root_get, .obj_create=t_create, .obj_clean=t_object, .obj_delete=t_object,
    .obj_set_pos=t_pos, .obj_set_size=t_pos, .obj_align=t_align,
    .obj_add_flag=t_add, .obj_clear_flag=t_clear, .obj_invalidate=t_invalidate,
    .style_set=t_style, .label_create=t_create, .label_set_text=t_text,
    .label_set_long_mode=t_mode, .arc_create=t_create, .arc_set_range=t_range,
    .arc_set_value=t_value, .line_create=t_create, .line_set_points=t_points,
    .font_get_line_height=t_font, .text_get_size=t_measure, .text_get_next_line=t_next_line,
    .image_create=t_image, .image_set_source=t_source, .anim_image_create=t_animation,
    .anim_image_set_sources=t_frames, .anim_image_set_frame_duration=t_duration,
    .anim_image_set_repeat_count=t_repeat, .anim_image_start=t_play, .anim_image_stop=t_play,
};
static void t_notify(bool active)
{
    gm_plugin_system_event_t e={0};
    e.struct_size=sizeof(e); e.type=GM_PLUGIN_SYSTEM_EVENT_CALL_UI; e.active=active;
    t_active=active; assert(t_callback); t_callback(t_context, &e);
}
static gm_plugin_result_t t_sub(gm_plugin_system_event_callback_t cb, void *ctx)
{ ++t_subscriptions; t_callback=cb; t_context=ctx; t_notify(t_active); return GM_PLUGIN_OK; }
static void t_unsub(void) { ++t_unsubscriptions; t_callback=NULL; }
static const gm_plugin_system_events_extension_api_t t_events={t_sub,t_unsub};
static const gm_plugin_libc_extension_api_t t_libc={
    .memcpy=memcpy, .memset=memset, .memmove=memmove, .memcmp=memcmp,
    .strlen=strlen, .strcmp=strcmp, .strncmp=strncmp, .snprintf=snprintf,
};
static gm_plugin_result_t t_discover(gm_plugin_extension_id_t id, const void **api)
{
    *api=NULL;
    if (id==GM_PLUGIN_EXTENSION_SYSTEM_EVENTS && !t_old_firmware) *api=&t_events;
    if (id==GM_PLUGIN_EXTENSION_LIBC) *api=&t_libc;
#ifdef TEST_WEB
    if (id==GM_PLUGIN_EXTENSION_LZ4) *api=&t_lz4;
#endif
    return *api ? GM_PLUGIN_OK : GM_PLUGIN_ENOTSUP;
}
static gm_plugin_result_t t_info(gm_plugin_display_info_t *d)
{ memset(d,0,sizeof(*d)); d->width=600; d->height=350; d->pixel_format=GM_PLUGIN_PIXEL_GRAY_4; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_lock(uint16_t y, gm_plugin_framebuffer_surface_t *s)
{
    assert(!t_active || t_old_firmware); ++t_locks;
    s->pixels=t_pixels+y*300; s->width=600; s->height=(350-y < 175 ? 350-y : 175); s->y=y; s->stride=300;
    return GM_PLUGIN_OK;
}
static gm_plugin_result_t t_unlock(const gm_plugin_rect_t *r, bool p)
{ (void)r; (void)p; assert(!t_active || t_old_firmware); return GM_PLUGIN_OK; }
static gm_plugin_result_t t_send(gm_plugin_bt_channel_t c, const void *d, uint32_t n)
{
#ifdef TEST_READER
    if (c == READER_EVENT_CHANNEL && n == sizeof(t_locale_packet) &&
        ((const uint8_t *)d)[1] == EVENT_LOCALE) {
        memcpy(t_locale_packet, d, n);
        ++t_locale_reports;
    }
    if (c == READER_EVENT_CHANNEL && n == sizeof(t_call_packet) &&
        ((const uint8_t *)d)[1] == EVENT_CALL_UI) {
        memcpy(t_call_packet, d, n);
        ++t_call_reports;
    }
    if (c == READER_EVENT_CHANNEL && n == 11U &&
        ((const uint8_t *)d)[1] == EVENT_ACTION &&
        ((const uint8_t *)d)[6] == ACTION_TOGGLE_NARRATION)
        ++t_narration_toggles;
    if (c == READER_EVENT_CHANNEL && n == sizeof(t_preview_ack) &&
        ((const uint8_t *)d)[1] == EVENT_PAGE_PREVIEW)
        memcpy(t_preview_ack, d, n);
    if (c == READER_EVENT_CHANNEL && n == sizeof(t_follow_ack) &&
        ((const uint8_t *)d)[1] == EVENT_FOLLOW_READY) {
        memcpy(t_follow_ack, d, n); ++t_follow_acks;
        t_layout_at_ack = t_layout_calls;
        t_windows_at_ack = t_window_requests;
    }
    if (c == READER_EVENT_CHANNEL && n >= 2 && ((const uint8_t *)d)[1] == EVENT_NEED_WINDOW)
        ++t_window_requests;
    if (c == READER_EVENT_CHANNEL && n == 14 && ((const uint8_t *)d)[1] == EVENT_NEED_IMAGE)
        ++t_image_requests;
#endif
    (void)c; (void)d; (void)n;
#ifdef TEST_WEB
    if (c == WEB_BRIDGE_CHANNEL_FRAME_STATUS && n == sizeof(t_last_status))
        memcpy(t_last_status, d, n);
#endif
    ++t_sends; return t_send_result;
}
static uint32_t t_now(void) { return 100; }
static void t_log(const char *s, ...) { (void)s; }
static void t_exit(void) { assert(!"unexpected exit"); }
static gm_plugin_result_t t_imu_enable(gm_plugin_imu_modes_t m) { (void)m; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_imu_read(gm_plugin_imu_sample_t *s) { memset(s,0,sizeof(*s)); return GM_PLUGIN_OK; }
static const char *t_language = "en";
static gm_plugin_result_t t_locale_result = GM_PLUGIN_OK;
static gm_plugin_result_t t_locale(char *s) { strcpy(s,t_language); return t_locale_result; }
static bool t_screen(void) { return true; }
static gm_plugin_result_t t_bool(bool v) { (void)v; return GM_PLUGIN_OK; }
static gm_plugin_display_brightness_t t_brightness(void) { return 2; }
static gm_plugin_display_distance_t t_distance(void) { return 2; }
static gm_plugin_display_height_t t_height(void) { return 2; }
static gm_plugin_result_t t_set_brightness(gm_plugin_display_brightness_t v) { (void)v; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_set_distance(gm_plugin_display_distance_t v) { (void)v; return GM_PLUGIN_OK; }
static gm_plugin_result_t t_set_height(gm_plugin_display_height_t v) { (void)v; return GM_PLUGIN_OK; }

int main(void)
{
    gm_plugin_host_api_t host={0}; gm_plugin_descriptor_t plugin={0};
    host.struct_size=sizeof(host); host.abi_version=GM_PLUGIN_ABI_MIN_VERSION;
    host.capabilities=~(gm_plugin_capabilities_t)0;
    host.graphics.lvgl=&t_ui; host.graphics.framebuffer.lock=t_lock;
    host.graphics.framebuffer.unlock=t_unlock; host.display_get_info=t_info;
    host.extension_get=t_discover; host.monotonic_ms=t_now; host.bt_send=t_send;
    host.log=t_log; host.app_exit=t_exit; host.alloc=malloc; host.free=free;
    host.imu_enable=t_imu_enable; host.imu_read=t_imu_read; host.locale_get=t_locale;
    host.display_control.screen_is_on=t_screen; host.display_control.screen_turn_on=t_bool;
    host.display_control.auto_brightness_block=t_bool;
    host.display_control.brightness_get=t_brightness; host.display_control.brightness_set=t_set_brightness;
    host.display_control.distance_get=t_distance; host.display_control.distance_set=t_set_distance;
    host.display_control.height_get=t_height; host.display_control.height_set=t_set_height;
    plugin.struct_size=sizeof(plugin);
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_OK);
    t_active=true;
    memset(t_pixels,0xa5,sizeof(t_pixels));
    assert(plugin.on_start(plugin.context)==GM_PLUGIN_OK);
    assert(t_subscriptions==1 && t_hidden && s_call_ui.active && t_locks==0);
    for (unsigned i=0;i<20;++i) if (plugin.on_loop) plugin.on_loop(plugin.context,40);
#ifdef TEST_BLUETOOTH
    unsigned before=t_sends;
    gm_plugin_event_t event={0}; event.type=GM_PLUGIN_EVENT_BT_MESSAGE;
    event.data.bt.channel=TEXT_CHANNEL; event.data.bt.data=(const uint8_t *)"hello"; event.data.bt.length=5;
    assert(plugin.on_event(plugin.context,&event)); assert(t_sends>before);
#endif
#ifdef TEST_PET
    unsigned before=t_sends;
    gm_plugin_event_t event={0}; event.type=GM_PLUGIN_EVENT_BUTTON;
    event.data.button.action=GM_PLUGIN_BUTTON_ACTION_SINGLE;
    assert(plugin.on_event(plugin.context,&event)); assert(t_sends>before);
    uint32_t animation_before=s_pet.animation_ms;
    plugin.on_loop(plugin.context,FRAME_MS); assert(s_pet.animation_ms>animation_before);
    assert(render(&s_pet)==GM_PLUGIN_OK);
#endif
#ifdef TEST_WEB
    unsigned before=t_sends; uint8_t bitmap[11]={0,0,0,0,0,2,0,1,0,1,0xff};
    assert(draw_bitmap(&context,bitmap,sizeof(bitmap),true)==GM_PLUGIN_OK);
    uint8_t begin[6]={0,0,0,7,0,1};
    uint8_t tile[21]={0};
    handle_frame_begin(&context,begin,sizeof(begin));
    assert(context.frame_active && t_last_status[18]==FRAME_STATUS_OK);
    write_u32(tile,7); memcpy(tile+6,bitmap,10); write_u32(tile+16,1); tile[20]=0xff;
    handle_frame_tile_lz4(&context,tile,sizeof(tile));
    assert(!context.frame_active && context.frame_next_tile==1);
    assert(t_last_status[18]==FRAME_STATUS_OK && t_last_status[19]==1);
    handle_frame_tile_lz4(&context,tile,sizeof(tile)); /* Retransmit is still ACKed. */
    assert(t_last_status[18]==FRAME_STATUS_OK && t_last_status[19]==1);
    gm_plugin_event_t event={0}; event.type=GM_PLUGIN_EVENT_BT_MESSAGE;
    event.data.bt.channel=WEB_BRIDGE_CHANNEL_PING;
    event.data.bt.data=bitmap; event.data.bt.length=sizeof(bitmap);
    assert(plugin.on_event(plugin.context,&event)); assert(t_sends>before);
#endif
#ifdef TEST_READER
    unsigned before=t_sends;
    uint8_t tile[19+300]={0};
    reader.session=1; reader.active=1; reader.current_page=0;
    reader.page_type[0]=PAGE_IMAGE; reader.page_image_id[0]=7;
    reader.image_id=7; reader.image_receiving=1; reader.image_tile_count=350;
    write_u32(tile+2,1); write_u32(tile+6,7); write_u16(tile+14,1); write_u16(tile+16,300);
    assert(handle_image_tile(&reader,tile,sizeof(tile)));
    assert(reader.image_next_tile==1 && t_sends>before);

#endif
    assert(t_locks==0);
    for (unsigned i=0;i<sizeof(t_pixels);++i) assert(t_pixels[i]==0xa5);
    t_notify(false); assert(!t_hidden && s_call_ui.redraw_pending);
#ifdef TEST_READER
    /* Resume must not cancel the transfer midway or lose a busy-queue retry. */
    plugin.on_loop(plugin.context,0);
    assert(reader.image_receiving && s_call_ui.redraw_pending && !reader.waiting_image);
    /* A stalled phone transfer must time out instead of blocking restoration. */
    t_send_result=GM_PLUGIN_EBUSY;
    plugin.on_loop(plugin.context,IMAGE_RESTORE_IDLE_MS - 1);
    assert(reader.image_receiving && s_call_ui.redraw_pending);
    plugin.on_loop(plugin.context,1);
    assert(!reader.image_receiving);
    assert(s_call_ui.redraw_pending && !reader.waiting_image);
    t_send_result=GM_PLUGIN_OK;
#endif
    if (plugin.on_loop) plugin.on_loop(plugin.context,0);
#if defined(TEST_PET) || defined(TEST_IMU) || defined(TEST_FRAMEBUFFER)
    assert(t_locks>0 && !s_call_ui.redraw_pending);
#endif
#ifdef TEST_READER
    assert(reader.waiting_image && t_sends>before+1);
    /* Follow only acknowledges laid-out text, not receipt of a seek. */
    reset_private_data(&reader);
    reader.session=7; reader.total_bytes=1000; reader.connected=1;
    reader.reading_mode=MODE_PAGE;
    calculate_layout(&reader);
    uint8_t follow[14]={1,COMMAND_FOLLOW};
    write_u32(follow+2,7); write_u32(follow+6,42); write_u32(follow+10,100);
    assert(!receive_message(&reader,follow,13));
    write_u32(follow+2,8); assert(!receive_message(&reader,follow,14));
    write_u32(follow+2,7);
    reader.playing=1;
    assert(receive_message(&reader,follow,14));
    assert(!reader.playing && reader.waiting && reader.requested_offset==100);
    assert(t_follow_acks==0);
    uint8_t window[31]={1,COMMAND_WINDOW};
    write_u32(window+2,7); write_u32(window+6,99); window[10]=1;
    memcpy(window+11,"abcdefghijklmnopqrst",20);
    assert(!receive_message(&reader,window,sizeof(window)));
    assert(t_follow_acks==0);
    write_u32(window+6,100);
    assert(receive_message(&reader,window,sizeof(window)));
    assert(t_follow_acks==1 && read_u32(t_follow_ack+6)==42);
    assert(read_u32(t_follow_ack+10)==100 && read_u32(t_follow_ack+14)==120);
    assert(!reader.playing && visible_offset(&reader)==100);
    write_u32(follow+6,43); write_u32(follow+10,104);
    assert(receive_message(&reader,follow,14));
    assert(t_follow_acks==2 && read_u32(t_follow_ack+10)==104);
    assert(visible_offset(&reader)==104 && !reader.playing);
    reader.reading_mode=MODE_PAGE; reader.page_interval_seconds=4;
    plugin.on_loop(plugin.context,60000); /* Narration must outlast the auto-turn timer. */
    assert(visible_offset(&reader)==104);
    write_u32(follow+10,1000); assert(!receive_message(&reader,follow,14));
    /* A prefetched page survives replacement of the text window. Turning to
     * it performs no layout/transfer before READY; refill is lower priority. */
    reader.active=1; reader.current_page=0; reader.next_ready=1;
    reader.page_start[0]=100; reader.page_end[0]=120;
    reader.page_start[1]=120; reader.page_end[1]=140;
    reader.page_line_offset[1][0]=120; reader.page_lines[1]=1;
    reader.page_type[0]=reader.page_type[1]=PAGE_TEXT;
    strcpy(reader.page_text[1],"prefetched page");
    reader.window_offset=500; reader.window_length=0; reader.waiting=0;
    unsigned layouts=t_layout_calls, requests=t_window_requests;
    uint8_t peek[14]={1,COMMAND_PEEK_PAGE};
    write_u32(peek+2,7); write_u32(peek+6,50); write_u32(peek+10,120);
    assert(!receive_message(&reader,peek,13));
    write_u32(peek+2,8); assert(!receive_message(&reader,peek,14)); write_u32(peek+2,7);
    assert(receive_message(&reader,peek,14));
    assert(read_u32(t_preview_ack+6)==50 && read_u32(t_preview_ack+10)==120 && read_u32(t_preview_ack+14)==140);
    assert(reader.current_page==0 && reader.next_ready==1);
    assert(t_layout_calls==layouts && t_window_requests==requests);
    write_u32(peek+10,121); assert(receive_message(&reader,peek,14));
    assert(read_u32(t_preview_ack+14)==0 && reader.current_page==0);
    write_u32(follow+10,120);
    assert(receive_message(&reader,follow,14));
    assert(reader.current_page==1 && visible_offset(&reader)==120);
    assert(strcmp(reader.page_text[1],"prefetched page")==0);
    assert(read_u32(t_follow_ack+10)==120 && read_u32(t_follow_ack+14)==140);
    assert(t_layout_at_ack==layouts && t_windows_at_ack==requests);
    assert(t_window_requests==requests+1 && reader.requested_offset==140);
    /* Retrying the same page neither relayouts it nor duplicates prefetch. */
    assert(receive_message(&reader,follow,14));
    assert(t_layout_calls==layouts && t_window_requests==requests+1);
    assert(visible_offset(&reader)==120 && !reader.playing);
    /* Speech mode never enables timed page turns; clicks request the phone
     * to pause/resume, including while already paused. */
    uint8_t narration[9]={1,COMMAND_CONTROL};
    write_u32(narration+2,7); narration[6]=CONTROL_NARRATION_STATE;
    write_u16(narration+7,1);
    assert(receive_message(&reader,narration,sizeof(narration)));
    assert(reader.narration_state==1 && !reader.playing);
    assert(t_call_reports==0);
    t_notify(true);
    t_send_result=GM_PLUGIN_EBUSY;
    plugin.on_loop(plugin.context,1);
    assert(t_call_reports==1 && !reader.call_reported);
    t_send_result=GM_PLUGIN_OK;
    plugin.on_loop(plugin.context,249);
    assert(t_call_reports==1);
    plugin.on_loop(plugin.context,1);
    assert(t_call_reports==2 && reader.call_reported && t_call_packet[0]==1 &&
           read_u32(t_call_packet+2)==7 && t_call_packet[6]==1);
    plugin.on_loop(plugin.context,100);
    assert(t_call_reports==2);
    t_notify(false);
    plugin.on_loop(plugin.context,1);
    assert(t_call_reports==3 && !reader.call_reported && t_call_packet[6]==0);
    gm_plugin_event_t click={0}; click.type=GM_PLUGIN_EVENT_BUTTON;
    click.data.button.button=GM_PLUGIN_BUTTON_PRIMARY;
    click.data.button.action=GM_PLUGIN_BUTTON_ACTION_SINGLE;
    assert(handle_button(&reader,&click));
    assert(t_narration_toggles==1 && !reader.playing);
    write_u16(narration+7,2); assert(receive_message(&reader,narration,9));
    assert(handle_button(&reader,&click));
    assert(t_narration_toggles==2 && !reader.playing);
    write_u16(narration+7,3); assert(!receive_message(&reader,narration,9));
    write_u16(narration+7,0); assert(receive_message(&reader,narration,9));
    assert(handle_button(&reader,&click)); assert(reader.playing);
    assert(t_narration_toggles==2);
    reader.narration_state=2;
    narration[6]=CONTROL_DISPLAY_VISIBLE;write_u16(narration+7,0);
    unsigned hides=t_child_hides, shows=t_child_shows, locks=t_locks;
    uint32_t position=visible_offset(&reader);
    assert(receive_message(&reader,narration,9));
    assert(reader.display_hidden && reader.narration_state==2);
    assert(t_child_hides==hides+5 && !t_hidden); /* body, chapter, progress, two strokes */
    assert(draw_image_tile(&reader,t_pixels,0,1,300,true)==GM_PLUGIN_OK);
    assert(t_locks==locks); /* Late image tiles cannot repaint the hidden novel. */
    click.data.button.action=GM_PLUGIN_BUTTON_ACTION_DOUBLE;
    t_send_result=GM_PLUGIN_EBUSY;
    assert(handle_button(&reader,&click));
    assert(t_child_shows==shows && !reader.notice_elapsed);
    t_send_result=GM_PLUGIN_OK;
    assert(handle_button(&reader,&click));
    assert(t_child_shows==shows+1 && reader.notice_elapsed==NOTICE_DURATION_MS);
    assert(reader.display_hidden && reader.narration_state==2 && visible_offset(&reader)==position);
    shows=t_child_shows;
    show_notice(&reader,ICON_PAUSE);
    assert(t_child_shows==shows+2 && reader.notice_elapsed==NOTICE_DURATION_MS);
    assert(reader.display_hidden && reader.pause_indicated);
    show_notice(&reader,ICON_PLAY);
    assert(t_child_shows==shows+3 && reader.display_hidden && !reader.pause_indicated);
    shows=t_child_shows;
    write_u16(narration+7,1);assert(receive_message(&reader,narration,9));
    assert(!reader.display_hidden && t_child_shows==shows+3);
    assert(reader.narration_state==2 && visible_offset(&reader)==position);
    write_u16(narration+7,2);assert(!receive_message(&reader,narration,9));
    /* Suppress requests and stale transfers until narration is stopped. */
    reader.page_type[reader.current_page]=PAGE_IMAGE;
    reader.page_image_id[reader.current_page]=7;
    reader.image_receiving=1;
    unsigned images=t_image_requests;
    narration[6]=CONTROL_NARRATION_STATE;
    write_u16(narration+7,1);assert(receive_message(&reader,narration,9));
    assert(!reader.image_receiving && !reader.waiting_image);
    activate_current_page(&reader);
    uint8_t begin[16]={1,COMMAND_IMAGE_BEGIN};
    write_u32(begin+2,7);write_u32(begin+6,7);
    write_u16(begin+10,reader.display_width);write_u16(begin+12,reader.display_height);
    write_u16(begin+14,15);
    assert(!receive_message(&reader,begin,sizeof(begin)));
    write_u16(narration+7,2);assert(receive_message(&reader,narration,9));
    activate_current_page(&reader);
    s_call_ui.redraw_pending=true;
    plugin.on_loop(plugin.context,1);
    assert(t_image_requests==images && !reader.waiting_image);
    s_call_ui.redraw_pending=false;
    write_u16(narration+7,0);assert(receive_message(&reader,narration,9));
    plugin.on_loop(plugin.context,1);
    assert(t_image_requests==images+1 && reader.waiting_image);
    assert(receive_message(&reader,begin,sizeof(begin)) && reader.image_receiving);
    reset_private_data(&reader); assert(reader.follow_request==0 && reader.narration_state==0);
    /* UI locale is optional, case-insensitive and independently read on glasses. */
    t_language="ZH_hant"; assert(read_locale(&reader)==LOCALE_CHINESE);
    t_language="zh-CN"; plugin.on_loop(plugin.context,1000);
    assert(reader.chinese==1);
    assert(t_reader_text && strcmp(t_reader_text,"全文")==0);
    t_language="en-US"; plugin.on_loop(plugin.context,1000);
    assert(reader.chinese==0);
    assert(strcmp(t_reader_text,"Full Text")==0);
    t_language="zho"; assert(read_locale(&reader)==LOCALE_ENGLISH);
    t_language="zh"; t_locale_result=GM_PLUGIN_ESTATE; assert(read_locale(&reader)==LOCALE_UNAVAILABLE);
    t_locale_result=GM_PLUGIN_OK;
    host.capabilities &= ~GM_PLUGIN_CAP_LOCALE; assert(read_locale(&reader)==LOCALE_UNAVAILABLE);
    host.capabilities |= GM_PLUGIN_CAP_LOCALE;
    host.locale_get=NULL; assert(read_locale(&reader)==LOCALE_UNAVAILABLE);
    host.locale_get=t_locale; t_language="en";
    /* Locale exchange is opt-in and precedes the first book. */
    assert(t_locale_reports==0);
    reader.session=0;
    uint8_t watch[6]={1,11};
    assert(!receive_message(&reader,watch,6));
    write_u32(watch+2,0x12345678);
    assert(!receive_message(&reader,watch,5));
    assert(receive_message(&reader,watch,6));
    assert(t_locale_reports==1 && t_locale_packet[0]==1 && t_locale_packet[1]==9 &&
           read_u32(t_locale_packet+2)==0x12345678 && t_locale_packet[6]==2);
    t_language="de-DE"; plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==1);
    t_language="zh-TW"; t_send_result=GM_PLUGIN_EBUSY;
    plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==2 && t_locale_packet[6]==1);
    t_send_result=GM_PLUGIN_OK;
    plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==3 && t_locale_packet[6]==1);
    t_language=""; plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==4 && t_locale_packet[6]==0);
    t_language="en"; plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==5 && t_locale_packet[6]==2);
    gm_plugin_event_t disconnect={0}; disconnect.type=GM_PLUGIN_EVENT_CONNECTION;
    assert(plugin.on_event(plugin.context,&disconnect));
    assert(!reader.locale_watch && !receive_message(&reader,watch,6));
    disconnect.data.connection.connected=true;
    assert(plugin.on_event(plugin.context,&disconnect));
    t_language="zh"; plugin.on_loop(plugin.context,1000);
    assert(t_locale_reports==5);
#endif
#ifdef TEST_WEB
    /* A complete call can occur between tiles: never present only the tail. */
    write_u32(begin,8); write_u16(begin+4,2);
    handle_frame_begin(&context,begin,sizeof(begin));
    write_u32(tile,8); write_u16(tile+4,0);
    handle_frame_tile_lz4(&context,tile,sizeof(tile));
    assert(context.frame_next_tile==1 && context.frame_active);
    t_notify(true); t_notify(false);
    unsigned partial_locks=t_locks;
    write_u16(tile+4,1);
    handle_frame_tile_lz4(&context,tile,sizeof(tile));
    assert(t_locks==partial_locks && !context.frame_active && t_last_status[19]==1);
    write_u32(begin,9); write_u16(begin+4,1);
    handle_frame_begin(&context,begin,sizeof(begin));
    write_u32(tile,9); write_u16(tile+4,0);
    handle_frame_tile_lz4(&context,tile,sizeof(tile));
    assert(t_locks>partial_locks && !context.frame_active && t_last_status[19]==1);
#endif
    t_notify(true);
    unsigned locks_before=t_locks;
    if (plugin.on_loop) plugin.on_loop(plugin.context,40);
    assert(t_locks==locks_before && t_hidden);
    plugin.on_stop(plugin.context);
    assert(!t_callback && !t_hidden && t_unsubscriptions==1);
    /* Firmware without extension ID 5 still loads and runs the example. */
    t_active=false; t_old_firmware=true;
    assert(plugin.on_start(plugin.context)==GM_PLUGIN_OK);
    assert(!s_call_ui.active && !t_hidden && t_subscriptions==1);
    plugin.on_stop(plugin.context);
    puts("example call UI passed: " TEST_PLUGIN_SOURCE);
    return 0;
}

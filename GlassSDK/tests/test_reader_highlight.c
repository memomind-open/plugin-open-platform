#define TEST_PLUGIN_SOURCE "../examples/novel_reader/novel_reader.c"
#define TEST_READER
#define main existing_reader_tests
#include "test_examples_call.c"
#undef main

static unsigned char page_ids[2];
static uint32_t starts[2], ends[2];
static unsigned slot_of(gm_plugin_lvgl_obj_t *o) { return o == (void *)&page_ids[1] ? 1U : 0U; }
static void selection_start(gm_plugin_lvgl_obj_t *o, uint32_t n) { starts[slot_of(o)] = n; }
static void selection_end(gm_plugin_lvgl_obj_t *o, uint32_t n) { ends[slot_of(o)] = n; }
static void packet(uint8_t *p, uint32_t session, uint32_t start, uint32_t end)
{
    p[0]=1; p[1]=COMMAND_HIGHLIGHT;
    write_u32(p+2,session);write_u32(p+6,start);write_u32(p+10,end);
}

typedef struct { int x, y, width, height; bool hidden; unsigned points; } label_box_t;
static void track_points(gm_plugin_lvgl_obj_t *o, const gm_plugin_lvgl_point_t *p, uint16_t n)
{
    label_box_t *box = (void *)o;
    box->points = n;
    for (unsigned i = 0; i < n; ++i) {
        assert(p[i].x >= 2 && p[i].x <= box->width - 2);
        assert(p[i].y >= 2 && p[i].y <= box->height - 2);
    }
}
static void track_pos(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_coord_t x, gm_plugin_lvgl_coord_t y)
{
    label_box_t *box = (void *)o;
    box->x = x; box->y = y;
}
static void track_size(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_coord_t w, gm_plugin_lvgl_coord_t h)
{
    label_box_t *box = (void *)o;
    box->width = w; box->height = h;
}
static void hide_label(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_flag_t flag)
{ if (flag & GM_PLUGIN_LVGL_FLAG_HIDDEN) ((label_box_t *)o)->hidden = true; }
static void show_label(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_flag_t flag)
{ if (flag & GM_PLUGIN_LVGL_FLAG_HIDDEN) ((label_box_t *)o)->hidden = false; }
static gm_plugin_lvgl_coord_t font_height(const gm_plugin_lvgl_font_t *font)
{ return font ? 34 : 26; }

static void test_header_notices(void)
{
    gm_plugin_host_api_t host = { .bt_send = t_send };
    gm_plugin_lvgl_api_t ui = t_ui;
    label_box_t chapter = {0}, icon = {0}, second = {0}, progress = {0}, body = {0};
    novel_reader_t s = { .ui = &ui, .host = &host, .libc = &t_libc, .session = 7,
        .chapter_label = (void *)&chapter, .icon = {(void *)&icon, (void *)&second},
        .footer = (void *)&progress, .viewport = (void *)&body,
        .viewport_width = 600 - 2 * SIDE_MARGIN, .viewport_height = 350 - TOP_MARGIN - BOTTOM_MARGIN };
    ui.obj_set_pos = track_pos; ui.obj_set_size = track_size;
    ui.line_set_points = track_points;
    ui.obj_add_flag = hide_label; ui.obj_clear_flag = show_label;
    ui.font_get_line_height = font_height; ui.font_large = (void *)&page_ids[1];
    uint8_t title[6 + CHAPTER_TITLE_BYTES] = {1, COMMAND_CHAPTER, 0, 0, 0, 7};
    memset(title + 6, 'W', CHAPTER_TITLE_BYTES);
    for (s.reading_mode = MODE_SCROLL; s.reading_mode <= MODE_PAGE; ++s.reading_mode) {
        for (s.font_mode = FONT_DEFAULT; s.font_mode <= FONT_LARGE; ++s.font_mode) {
            calculate_layout(&s);
            int title_width = chapter.width;
            assert(title_width == 444 && chapter.height == 26);
            show_notice(&s, ICON_PAUSE);
            assert(receive_message(&s, title, sizeof(title)));
            assert(!icon.hidden && !second.hidden && !chapter.hidden && !progress.hidden);
            assert(icon.points == 2 && second.points == 2 && second.x == icon.x && second.y == icon.y);
            assert(chapter.x + chapter.width + HEADER_GAP <= icon.x);
            assert(icon.x + icon.width + HEADER_GAP <= progress.x);
            assert(icon.y + icon.height <= body.y && chapter.y + chapter.height <= body.y);
            on_loop(&s, 3000);
            assert(!icon.hidden && !second.hidden);
            show_notice(&s, ICON_BOOKMARK);
            assert(!icon.hidden && second.hidden && icon.points == 6);
            on_loop(&s, 1499);
            assert(second.hidden);
            on_loop(&s, 1);
            assert(!icon.hidden && !second.hidden && !chapter.hidden);
            show_notice(&s, ICON_PLAY);
            on_loop(&s, NOTICE_DURATION_MS - 1);
            assert(!icon.hidden && second.hidden && icon.points == 9);
            on_loop(&s, 1);
            assert(icon.hidden && second.hidden && !chapter.hidden && chapter.width == title_width);
            assert(strlen(s.chapter_title) == CHAPTER_TITLE_BYTES);
        }
    }
    uint8_t hide[9] = {1, COMMAND_CONTROL, 0, 0, 0, 7, CONTROL_DISPLAY_VISIBLE, 0, 0};
    assert(receive_message(&s, hide, sizeof(hide)));
    show_notice(&s, ICON_PAUSE);
    assert(!icon.hidden && !second.hidden && chapter.hidden && body.hidden && progress.hidden);
    on_loop(&s, NOTICE_DURATION_MS);
    assert(icon.hidden && second.hidden && chapter.hidden && body.hidden && progress.hidden);
    show_notice(&s, ICON_BOOKMARK);
    on_loop(&s, NOTICE_DURATION_MS - 1);
    assert(!icon.hidden && icon.points == 6 && second.hidden && chapter.hidden && body.hidden && progress.hidden);
    on_loop(&s, 1);
    assert(icon.hidden && second.hidden && chapter.hidden && body.hidden && progress.hidden);
    assert(s.display_hidden && s.pause_indicated);
    hide[8] = 1;
    assert(receive_message(&s, hide, sizeof(hide)));
    assert(!icon.hidden && !second.hidden && !chapter.hidden && !body.hidden && !progress.hidden);
    puts("reader icons: long title, page/scroll, both fonts, pause/restore, expiry and hidden display passed");
}

static uint8_t progress_packet[16];
static uint32_t progress_size;
static gm_plugin_result_t capture_progress(gm_plugin_bt_channel_t channel, const void *data, uint32_t size)
{
    if (channel == READER_EVENT_CHANNEL && ((const uint8_t *)data)[1] == EVENT_PROGRESS) {
        assert(size == 12 || size == 16);
        memcpy(progress_packet, data, size);
        progress_size = size;
    }
    return GM_PLUGIN_OK;
}

static void test_scroll_after_narration(void)
{
    gm_plugin_host_api_t host = { .bt_send = capture_progress };
    novel_reader_t s = { .ui = &t_ui, .host = &host, .libc = &t_libc, .session = 7,
        .viewport_width = 580, .viewport_height = 320, .connected = 1, .total_bytes = 1000,
        .reading_mode = MODE_PAGE, .narration_state = 2, .resume_offset = 100, .speed = 16 };
    uint8_t command[9] = {1, COMMAND_CONTROL, 0, 0, 0, 7, CONTROL_SET_MODE, 0, MODE_SCROLL};
    assert(receive_message(&s, command, sizeof(command)));
    assert(s.waiting && s.requested_offset == 100 && s.playing && !s.narration_state);
    assert(progress_size == 12);
    uint8_t window[31] = {1, COMMAND_WINDOW, 0, 0, 0, 7, 0, 0, 0, 100, 1};
    memcpy(window + 11, "abcdefghijklmnopqrst", 20);
    assert(receive_message(&s, window, sizeof(window)));
    command[6] = CONTROL_PROGRESS_RANGE;
    command[8] = 1;
    assert(receive_message(&s, command, sizeof(command)));
    assert(progress_size == 16 && read_u32(progress_packet + 6) == 100 && read_u32(progress_packet + 12) == 120);
    command[6] = CONTROL_NARRATION_STATE;
    command[8] = 0;
    assert(receive_message(&s, command, sizeof(command)));
    uint8_t late_follow[14] = {1, COMMAND_FOLLOW, 0, 0, 0, 7, 0, 0, 0, 1, 0, 0, 0, 110};
    assert(!receive_message(&s, late_follow, sizeof(late_follow)));
    assert(!s.follow_request && visible_offset(&s) == 100);
    on_loop(&s, 500);
    assert(s.playing && s.scroll_y == 8);
    command[6] = CONTROL_PAUSE;
    assert(receive_message(&s, command, sizeof(command)));
    on_loop(&s, 500);
    assert(!s.playing && s.scroll_y == 8);
    command[6] = CONTROL_PLAY;
    assert(receive_message(&s, command, sizeof(command)));
    on_loop(&s, 500);
    assert(s.playing && s.scroll_y == 16);
    s.next_ready = 1; s.page_lines[1] = 2;
    s.page_line_offset[1][0] = 120; s.page_line_offset[1][1] = 130; s.page_end[1] = 140;
    s.scroll_y = s.line_height - 1;
    assert(visible_end(&s) == 120);
    s.scroll_y = s.line_height;
    assert(visible_end(&s) == 130);
    s.scroll_y = 2 * s.line_height;
    assert(visible_end(&s) == 140);
    reset_private_data(&s);
    assert(!s.progress_range);
    puts("reader scroll: mode handoff, late idle, pause/resume, legacy and visible ranges passed");
}

int main(void)
{
    assert(existing_reader_tests()==0);
    test_header_notices();
    test_scroll_after_narration();
    gm_plugin_lvgl_api_t ui=t_ui;
    ui.label_set_selection_start=selection_start;ui.label_set_selection_end=selection_end;
    novel_reader_t s={0};s.ui=&ui;s.libc=&t_libc;s.session=7;s.total_bytes=200;
    s.page[0]=(void *)&page_ids[0];s.page[1]=(void *)&page_ids[1];
    s.page_start[0]=100;s.page_end[0]=112;s.page_start[1]=112;s.page_end[1]=119;
    strcpy(s.page_text[0],"A\xE4\xB8\xAD\xE6\x96\x87\xF0\x9F\x98\x80Z");
    strcpy(s.page_text[1],"Second.");
    uint8_t p[14];packet(p,7,104,112);
    assert(receive_message(&s,p,sizeof(p)));assert(starts[0]==2 && ends[0]==5);
    assert(starts[1]==GM_PLUGIN_LVGL_TEXT_SELECTION_OFF);
    packet(p,7,107,115);assert(receive_message(&s,p,sizeof(p)));
    assert(starts[0]==3 && ends[0]==5 && starts[1]==0 && ends[1]==3);
    assert(!receive_message(&s,p,13));packet(p,8,0,5);assert(!receive_message(&s,p,sizeof(p)));
    packet(p,7,10,201);assert(!receive_message(&s,p,sizeof(p)));
    packet(p,7,11,10);assert(!receive_message(&s,p,sizeof(p)));
    packet(p,7,0,0);assert(receive_message(&s,p,sizeof(p)));
    assert(starts[0]==GM_PLUGIN_LVGL_TEXT_SELECTION_OFF && ends[1]==GM_PLUGIN_LVGL_TEXT_SELECTION_OFF);
    s.page_type[1]=PAGE_IMAGE;packet(p,7,107,115);assert(receive_message(&s,p,sizeof(p)));
    assert(starts[1]==GM_PLUGIN_LVGL_TEXT_SELECTION_OFF);
    ui.label_set_selection_start=0;ui.label_set_selection_end=0;
    assert(receive_message(&s,p,sizeof(p))); /* Old Host: reading remains usable. */
    ui.label_set_selection_start=selection_start;ui.label_set_selection_end=selection_end;
    clear_highlight(&s);assert(s.highlight_end==0);
    puts("reader highlight: UTF-8, cross-page, malformed/stale, clear, image and old-Host checks passed");
    return 0;
}

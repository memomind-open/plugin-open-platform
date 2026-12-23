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

static void test_narration_turn(void)
{
    gm_plugin_host_api_t host = {.bt_send = t_send};
    novel_reader_t s = {.ui=&t_ui, .host=&host, .libc=&t_libc, .session=7,
        .viewport_width=580, .viewport_height=320, .connected=1, .total_bytes=40,
        .reading_mode=MODE_PAGE, .narration_state=2, .active=1, .next_ready=1,
        .page_start={0,20}, .page_end={20,40}, .page_lines={1,1},
        .page_line_offset={{0},{20}}, .page_type={PAGE_TEXT,PAGE_TEXT}};
    calculate_layout(&s);
    uint8_t follow[14] = {1, COMMAND_FOLLOW, 0,0,0,7, 0,0,0,1, 0,0,0,20};
    assert(receive_message(&s, follow, sizeof(follow)));
    assert(visible_offset(&s) == 20 && s.history_count == 1);
    assert(receive_message(&s, follow, sizeof(follow)) && s.history_count == 1);
    uint8_t turn[11] = {1, COMMAND_TURN, 0,0,0,7, 0,0,0,2, CONTROL_PAGE_UP};
    assert(!receive_message(&s, turn, sizeof(turn)-1));
    turn[10] = CONTROL_LINE_UP;
    assert(!receive_message(&s, turn, sizeof(turn)) && s.history_count == 1);
    turn[10] = CONTROL_PAGE_UP;
    unsigned replies = t_follow_acks;
    assert(receive_message(&s, turn, sizeof(turn)));
    assert(!s.active && s.waiting && !s.requested_offset && t_follow_acks == replies);
    uint8_t window[31] = {1, COMMAND_WINDOW, 0,0,0,7, 0,0,0,0,1};
    memcpy(window + 11, "abcdefghijklmnopqrst", 20);
    assert(receive_message(&s, window, sizeof(window)));
    assert(t_follow_acks == replies+1 && read_u32(t_follow_ack+6) == 2);
    assert(visible_offset(&s) == 0 && !s.history_count && !s.playing && s.narration_state == 2);
    window[9] = 20;
    assert(receive_message(&s, window, sizeof(window)));
    turn[9] = 3; turn[10] = CONTROL_PAGE_DOWN;
    assert(receive_message(&s, turn, sizeof(turn)));
    assert(read_u32(t_follow_ack+6) == 3 && read_u32(t_follow_ack+10) == 20);
    assert(read_u32(t_follow_ack+14) == 40 && !s.playing && s.history_count == 1);
    turn[9] = 4;
    assert(receive_message(&s, turn, sizeof(turn)) && s.history_count == 1);
    assert(visible_offset(&s) == 20 && read_u32(t_follow_ack+6) == 4);
    s.reading_mode = MODE_SCROLL;
    assert(!receive_message(&s, turn, sizeof(turn)));
    puts("reader turns: speech history, delayed window, paused seek, last page and mode guard passed");
}

static void test_page_timer_after_speech_failure(void)
{
    gm_plugin_host_api_t host = { .bt_send=capture_progress };
    novel_reader_t s = { .ui=&t_ui, .host=&host, .libc=&t_libc, .session=7,
        .connected=1, .total_bytes=200, .active=1, .playing=1, .reading_mode=MODE_PAGE,
        .page_interval_seconds=4, .page_elapsed=3900, .next_ready=1,
        .page_start={0,100}, .page_end={100,200}, .page_type={PAGE_TEXT,PAGE_TEXT} };
    uint8_t command[9]={1,COMMAND_CONTROL,0,0,0,7,CONTROL_NARRATION_STATE,0,1};
    assert(receive_message(&s,command,sizeof(command)) && !s.playing && !s.page_elapsed);
    command[8]=2;
    assert(receive_message(&s,command,sizeof(command)));
    on_loop(&s,5000);
    assert(!s.playing && s.current_page==0);
    command[8]=0;
    assert(receive_message(&s,command,sizeof(command)) && !s.playing);
    command[6]=CONTROL_PLAY;
    assert(receive_message(&s,command,sizeof(command)) && s.playing && !s.narration_state);
    on_loop(&s,3999);
    assert(s.current_page==0);
    on_loop(&s,1);
    assert(s.current_page==1);
    puts("reader fallback: pause holds and speech failure restores the configured page interval");
}

static uint32_t ten_byte_line(const char *s, const gm_plugin_lvgl_font_t *f,
    gm_plugin_lvgl_coord_t ls, gm_plugin_lvgl_coord_t w, gm_plugin_lvgl_coord_t *used, gm_plugin_lvgl_text_flag_t flags)
{
    uint32_t n = t_next_line(s, f, ls, w, used, flags);
    return n > 10U ? 10U : n;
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
    gm_plugin_lvgl_api_t ui = t_ui;
    ui.text_get_next_line = ten_byte_line;
    s.ui = &ui;
    s.history_count = 1;
    s.history[0] = 80;
    s.scroll_y = 0;
    command[6] = CONTROL_LINE_UP;
    assert(receive_message(&s, command, sizeof(command)));
    assert(s.waiting && s.requested_offset == 80 && s.seek_last_line);
    window[9] = 80;
    assert(receive_message(&s, window, sizeof(window)));
    assert(visible_offset(&s) == 90 && !s.seek_last_line);
    reset_private_data(&s);
    assert(!s.progress_range);
    puts("reader scroll: mode handoff, late idle, pause/resume, legacy and visible ranges passed");
}

typedef struct {
    label_box_t box;
    gm_plugin_lvgl_obj_t *parent;
    char text[48];
    int background, opacity;
} exit_widget_t;
static exit_widget_t widgets[32];
static unsigned widget_count;
static gm_plugin_lvgl_obj_t *new_widget(gm_plugin_lvgl_obj_t *parent)
{
    assert(parent && widget_count < sizeof(widgets) / sizeof(widgets[0]));
    exit_widget_t *w = &widgets[widget_count++];
    w->parent = parent;
    w->background = -1;
    return (void *)w;
}
static void widget_style(gm_plugin_lvgl_obj_t *o, gm_plugin_lvgl_style_prop_t prop,
                         gm_plugin_lvgl_style_value_t value, gm_plugin_lvgl_selector_t selector)
{
    exit_widget_t *w = (void *)o;
    if (selector != GM_PLUGIN_LVGL_SELECTOR_MAIN) return;
    if (prop == GM_PLUGIN_LVGL_STYLE_BG_COLOR) w->background = value.color.full;
    if (prop == GM_PLUGIN_LVGL_STYLE_BG_OPA) w->opacity = value.num;
}
static void widget_text(gm_plugin_lvgl_obj_t *o, const char *v)
{
    exit_widget_t *w = (void *)o;
    snprintf(w->text,sizeof(w->text),"%s",v);
}
static void test_exit_panel(void)
{
    gm_plugin_lvgl_api_t ui = t_ui;
    ui.obj_create=ui.label_create=ui.line_create=ui.arc_create=new_widget;
    ui.obj_set_size=track_size; ui.obj_add_flag=hide_label; ui.obj_clear_flag=show_label;
    ui.style_set=widget_style; ui.label_set_text=widget_text;
    gm_plugin_host_api_t host = { .display_get_info=t_info };
    novel_reader_t s = { .ui=&ui, .host=&host, .libc=&t_libc, .chinese=1 };
    assert(create_ui(&s)==GM_PLUGIN_OK);
    exit_widget_t *panel=(void *)s.exit_panel, *arc=(void *)s.exit_arc;
    exit_widget_t *digit=(void *)s.exit_digit, *title=(void *)s.exit_label, *hint=(void *)s.exit_hint;
    assert(panel->parent==s.root && panel->box.hidden && panel->background==0 && panel->opacity==255);
    assert(panel->box.width==600 && panel->box.height==350);
    assert(arc->parent==s.exit_panel && arc->box.width==80 && arc->box.height==80);
    assert(digit->parent==s.exit_panel && title->parent==s.exit_panel && hint->parent==s.exit_panel);
    set_exit_source(&s,1,true);
    assert(!panel->box.hidden && !strcmp(digit->text,"3") && !strcmp(title->text,"长按退出"));
    assert(!strcmp(hint->text,"松开取消"));
    s.exit_elapsed=1000; show_exit(&s); assert(!strcmp(digit->text,"2"));
    s.chinese=0; s.exit_elapsed=2000; show_exit(&s);
    assert(!strcmp(digit->text,"1") && !strcmp(title->text,"Hold to exit"));
    assert(!strcmp(hint->text,"Release to cancel"));
    s.active=1; s.page_type[0]=PAGE_IMAGE; s_call_ui.redraw_pending=false;
    assert(draw_image_tile(&s,NULL,0,1,300,true)==GM_PLUGIN_OK);
    set_exit_source(&s,1,false);
    assert(panel->box.hidden && s_call_ui.redraw_pending);
    s_call_ui.redraw_pending=false;
    s.display_hidden=1; s.narration_state=1;
    set_exit_source(&s,1,true); assert(!panel->box.hidden && !strcmp(digit->text,"3"));
    set_exit_source(&s,1,false);
    assert(panel->box.hidden && s.display_hidden && s.narration_state==1 && !s_call_ui.redraw_pending);
    puts("reader countdown: opaque full screen, bilingual labels, image restore and hidden display passed");
}

static unsigned exit_count, exit_attempts;
static void count_exit(void) { ++exit_count; }
static gm_plugin_result_t capture_exit(gm_plugin_bt_channel_t channel, const void *data, uint32_t n)
{
    const uint8_t *p = data;
    if (channel == READER_EVENT_CHANNEL && n == 11 && p[1] == EVENT_ACTION) {
        assert(p[0] == 1 && p[6] == 5 && read_u32(p+2) == 7 && read_u32(p+7) == 42);
        ++exit_attempts;
    }
    return t_send_result;
}

static void test_exit(void)
{
    gm_plugin_host_api_t host = { .bt_send=capture_exit, .app_exit=count_exit };
    novel_reader_t s = { .ui=&t_ui, .host=&host, .libc=&t_libc, .connected=1,
        .session=7, .resume_offset=42, .display_hidden=1, .narration_state=1 };
    gm_plugin_event_t key = {0};
    key.type=GM_PLUGIN_EVENT_BUTTON;
    key.data.button.button=GM_PLUGIN_BUTTON_PRIMARY;
    key.data.button.action=GM_PLUGIN_BUTTON_ACTION_LONG;
    assert(on_event(&s,&key));
    on_loop(&s,EXIT_HOLD_MS-1);
    key.data.button.action=GM_PLUGIN_BUTTON_ACTION_RELEASE;
    assert(on_event(&s,&key));
    on_loop(&s,10);
    assert(!exit_attempts && !exit_count);
    key.data.button.action=GM_PLUGIN_BUTTON_ACTION_VERY_LONG;
    assert(on_event(&s,&key));
    t_send_result=GM_PLUGIN_EBUSY;
    on_loop(&s,EXIT_HOLD_MS);
    assert(exit_attempts==1 && !exit_count);
    key.data.button.action=GM_PLUGIN_BUTTON_ACTION_RELEASE;
    assert(on_event(&s,&key));
    t_send_result=GM_PLUGIN_OK;
    on_loop(&s,EXIT_RETRY_MS);
    assert(exit_attempts==2 && !exit_count);
    uint8_t ack[]={1,4,0,0,0,8};
    assert(!receive_message(&s,ack,sizeof(ack)) && !exit_count);
    ack[5]=7;
    assert(receive_message(&s,ack,sizeof(ack)) && exit_count==1 && !s.narration_state);
    s.session=0; s.locale_watch=7; s.resume_offset=42;
    key.data.button.button=GM_PLUGIN_BUTTON_BACK;
    key.data.button.action=GM_PLUGIN_BUTTON_ACTION_TRIGGER;
    assert(on_event(&s,&key) && exit_attempts==3);
    on_loop(&s,EXIT_ACK_MS);
    assert(exit_count==2);
    s.connected=0;
    assert(on_event(&s,&key) && exit_count==3 && exit_attempts==3);
    puts("reader exit: cancellation, busy retry, session ACK, timeout and disconnect passed");
}

static uint8_t toc_sent[15];
static gm_plugin_result_t capture_toc(gm_plugin_bt_channel_t channel, const void *data, uint32_t n)
{
    const uint8_t *p = data;
    if (channel == READER_EVENT_CHANNEL && n == sizeof(toc_sent) && p[1] == EVENT_CONTENTS)
        memcpy(toc_sent, p, n);
    return t_send_result;
}

static void test_contents(void)
{
    gm_plugin_host_api_t host = { .bt_send=capture_toc, .display_get_info=t_info,
        .struct_size=sizeof(host), .extension_get=t_discover };
    novel_reader_t s = { .ui=&t_ui, .host=&host, .libc=&t_libc, .session=7, .connected=1,
        .total_bytes=512, .active=1, .playing=1, .reading_mode=MODE_PAGE,
        .page_interval_seconds=10, .display_hidden=1 };
    assert(create_ui(&s)==GM_PLUGIN_OK);
    s.page_end[0]=36;
    primary(&s,GM_PLUGIN_BUTTON_ACTION_TRIPLE,KEYS_PRIMARY);
    assert(s.toc.open && toc_sent[6]==TOC_OPEN && read_u32(toc_sent+11)==35);
    uint8_t p[23+15*3]={1,COMMAND_CONTENTS};
    write_u32(p+2,7); write_u32(p+10,31); write_u32(p+14,13); write_u32(p+18,6);
    p[22]=15;
    for (int i=0;i<15;i++) {
        p[23+3*i]=i==7; p[24+3*i]=1; p[25+3*i]=(uint8_t)('A'+i);
    }
    assert(!receive_message(&s,p,sizeof(p)));
    write_u32(p+6,s.toc.token);
    assert(!receive_message(&s,p,sizeof(p)-1));
    assert(receive_message(&s,p,sizeof(p)) && s.toc.selected==13 && s.toc.marked[7]);
    primary(&s,GM_PLUGIN_BUTTON_ACTION_SINGLE,KEYS_PRIMARY);
    assert(s.toc.selected==14);
    primary(&s,GM_PLUGIN_BUTTON_ACTION_DOUBLE,KEYS_PRIMARY);
    assert(s.toc.selected==13);
    gm_plugin_input_event_t e = { .struct_size=sizeof(e), .phase=GM_PLUGIN_INPUT_PHASE_MOVE,
        .key=GM_PLUGIN_INPUT_KEY_REL_WHEEL, .value=-1 };
    reader_input(&s,&e);
    assert(s.toc.selected==14 && s.toc.source==KEYS_MOUSE);
    e.phase=GM_PLUGIN_INPUT_PHASE_DOWN; e.key=GM_PLUGIN_INPUT_KEY_GAMEPAD_R1;
    reader_input(&s,&e);
    assert(s.toc.selected==19 && toc_sent[6]==TOC_PAGE && read_u32(toc_sent+11)==19);
    assert(!receive_message(&s,p,sizeof(p)));
    write_u32(p+18,12);
    assert(receive_message(&s,p,sizeof(p)) && s.toc.first==12);
    t_send_result=GM_PLUGIN_EBUSY;
    primary(&s,GM_PLUGIN_BUTTON_ACTION_LONG,KEYS_PRIMARY);
    primary(&s,GM_PLUGIN_BUTTON_ACTION_VERY_LONG,KEYS_PRIMARY);
    primary(&s,GM_PLUGIN_BUTTON_ACTION_RELEASE,KEYS_PRIMARY);
    assert(!s.toc.open && !s.exit_sources && s.display_hidden && s.toc.cancel_retries);
    t_send_result=GM_PLUGIN_OK;
    on_loop(&s,200);
    assert(!s.toc.cancel_retries && toc_sent[6]==TOC_CANCEL && s.session==7);
    e.key=GM_PLUGIN_INPUT_KEY_PREV; e.timestamp_ms=100;
    reader_input(&s,&e);
    e.phase=GM_PLUGIN_INPUT_PHASE_UP; e.timestamp_ms=700;
    reader_input(&s,&e);
    assert(s.toc.open && s.toc.source==KEYS_PAGER);
    write_u32(p+18,6); write_u32(p+6,s.toc.token);
    assert(receive_message(&s,p,sizeof(p)));
    on_loop(&s,30000);
    assert(!s.toc.open && s.session==7 && s.page_end[0]==36 && s.playing);

    e.phase=GM_PLUGIN_INPUT_PHASE_DOWN; e.key=GM_PLUGIN_INPUT_KEY_MENU;
    reader_input(&s,&e);
    write_u32(p+6,s.toc.token);
    assert(receive_message(&s,p,sizeof(p)));
    e.key=GM_PLUGIN_INPUT_KEY_DOWN; reader_input(&s,&e);
    e.key=GM_PLUGIN_INPUT_KEY_GAMEPAD_A; reader_input(&s,&e);
    assert(toc_sent[6]==TOC_SELECT && read_u32(toc_sent+11)==14 && s.session==7);
    uint8_t jump[25]={1,COMMAND_JUMP};
    write_u32(jump+2,7); write_u32(jump+6,s.toc.token);
    jump[10]=2; jump[11]=1; jump[12]=COMMAND_WINDOW;
    write_u32(jump+13,8); write_u32(jump+17,509);
    memcpy(jump+22,"abc",3);
    assert(!receive_message(&s,jump,sizeof(jump)) && s.session==7 && s.toc.open);
    jump[21]=1;
    assert(receive_message(&s,jump,sizeof(jump)));
    assert(!s.toc.open && s.session==8 && s.narration_state==2 && !s.playing);
    assert(s.display_hidden && visible_offset(&s)==509);
    assert(!receive_message(&s,jump,sizeof(jump)));
    puts("reader contents: keys, wheel, pager, cache, busy cancel, timeout and chapter jump passed");
}

static uint8_t slide_reply[11];
static gm_plugin_result_t slide_send(uint16_t channel, const void *data, uint32_t length)
{
    assert(channel == READER_EVENT_CHANNEL && length == sizeof(slide_reply));
    memcpy(slide_reply, data, length);
    return GM_PLUGIN_OK;
}

static void slide_label(gm_plugin_lvgl_obj_t *object, const char *text)
{
    assert(object);
    t_reader_text = text;
}

static gm_plugin_lvgl_obj_t *slide_image(gm_plugin_lvgl_obj_t *parent, const gm_plugin_lvgl_image_dsc_t *frame)
{
    assert(frame->format == GM_PLUGIN_LVGL_IMAGE_INDEXED_4BIT);
    assert(frame->width == 384 && frame->height == 224 && frame->data_size == 43072);
    assert(frame->data == slide_data && slide_data[3] == 255 && slide_data[60] == 255);
    for (unsigned i = 0; i < 6; ++i) assert(slide_data[64 + i * 7168] == i + 1);
    return t_create(parent);
}

static void test_narration_slides(void)
{
    gm_plugin_host_api_t host = {.bt_send = slide_send};
    gm_plugin_lvgl_api_t ui = t_ui;
    ui.label_set_text = slide_label;
    ui.image_create = slide_image;
    novel_reader_t s = {.ui = &ui, .host = &host, .libc = &t_libc, .session = 7,
        .connected = 1, .narration_state = 1, .reading_mode = MODE_PAGE,
        .slide_panel = (void *)&t_child, .display_width = 600, .display_height = 350};
    static uint8_t msg[11 + SLIDE_PART_BYTES] = {1, COMMAND_SLIDE, 0,0,0,7, 0,0,0,11};
    s.page_start[0] = 41;
    msg[5] = 6;
    assert(!receive_message(&s, msg, sizeof(msg)));
    msg[5] = 7;
    for (int language = 0; language < 2; ++language) {
        s.chinese = language;
        msg[10] = 1;
        assert(!receive_message(&s, msg, sizeof(msg)));
        for (unsigned part = 0; part < 6; ++part) {
            msg[10] = SLIDE_SHOW;
            assert(!receive_message(&s, msg, 11));
            msg[10] = (uint8_t)part;
            memset(msg + 11, part + 1, SLIDE_PART_BYTES);
            assert(receive_message(&s, msg, sizeof(msg)));
            assert(slide_reply[1] == EVENT_SLIDE && !memcmp(msg+2, slide_reply+2, 9));
        }
        msg[10] = SLIDE_SHOW;
        assert(receive_message(&s, msg, 11) && slide_reply[10] == SLIDE_SHOW);
        assert(!strcmp(t_reader_text, language ? "即将显示插图" : "Illustration coming up"));
        slide_tick(&s, 999);
        assert(!s.slide_visible);
        slide_tick(&s, 1);
        assert(s.slide_visible && s.slide_ms == 5000);
        slide_tick(&s, 4999);
        assert(s.slide_visible && slide_reply[10] == SLIDE_SHOW);
        slide_tick(&s, 1);
        assert(!s.slide_token && !s.slide_visible && slide_reply[10] == SLIDE_CANCEL);
        assert(!slide_data[64] && s.page_start[0] == 41);
    }
    msg[10] = 0;
    assert(receive_message(&s, msg, sizeof(msg)));
    msg[10] = SLIDE_CANCEL; msg[9] = 8;
    assert(!receive_message(&s, msg, 11) && s.slide_token == 11);
    msg[9] = 11;
    assert(receive_message(&s, msg, 11) && !s.slide_token);
    msg[10] = 0;
    s.narration_state = 2;
    assert(!receive_message(&s, msg, sizeof(msg)));
    s.narration_state = 1;
    assert(receive_message(&s, msg, sizeof(msg)));
    s.display_hidden = true;
    slide_tick(&s, 1);
    assert(!s.slide_token);
    puts("reader slides: sequencing, bilingual notice, five-second exposure, cancellation and cleanup passed");
}

int main(void)
{
    assert(existing_reader_tests()==0);
    test_narration_slides();
    test_exit_panel();
    test_contents();
    test_exit();
    test_header_notices();
    test_scroll_after_narration();
    test_narration_turn();
    test_page_timer_after_speech_failure();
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

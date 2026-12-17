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
int main(void)
{
    assert(existing_reader_tests()==0);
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

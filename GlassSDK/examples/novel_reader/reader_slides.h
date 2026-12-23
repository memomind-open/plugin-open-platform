/* gm.novel-reader 1.14: stage a single illustration while the phone reads.
 * Keep the page intact and release the speech queue when the overlay closes. */
#define SLIDE_WIDTH 384U
#define SLIDE_HEIGHT 224U
#define SLIDE_PARTS 6U
#define SLIDE_PART_BYTES (SLIDE_WIDTH * SLIDE_HEIGHT / 2U / SLIDE_PARTS)
#define SLIDE_SHOW SLIDE_PARTS
#define SLIDE_CANCEL (SLIDE_PARTS + 1U)
#define SLIDE_NOTICE_MS 1000U
#define SLIDE_DURATION_MS 5000U

_Alignas(4) static uint8_t slide_data[64U + SLIDE_WIDTH * SLIDE_HEIGHT / 2U];

static bool slide_ack(novel_reader_t *s, uint8_t part)
{
    uint8_t reply[11] = {PROTOCOL_VERSION, EVENT_SLIDE};
    write_u32(reply + 2, s->session);
    write_u32(reply + 6, s->slide_token);
    reply[10] = part;
    return s->host->bt_send(READER_EVENT_CHANNEL, reply, sizeof(reply)) == GM_PLUGIN_OK;
}

static void slide_clear(novel_reader_t *s)
{
    if (!s->slide_token) return;
    if (s->slide_panel) {
        s->ui->obj_add_flag(s->slide_panel, GM_PLUGIN_LVGL_FLAG_HIDDEN);
        /* Release LVGL's borrowed image before erasing or replacing pixels. */
        s->ui->obj_clean(s->slide_panel);
    }
    s->libc->memset(slide_data, 0, sizeof(slide_data));
    if (s->connected && s->session && s->slide_ms) (void)slide_ack(s, SLIDE_CANCEL);
    s->slide_token = s->slide_ms = 0;
    s->slide_parts = 0;
    s->slide_visible = false;
}

static bool slide_allowed(const novel_reader_t *s)
{
    return s->slide_panel && s->session && s->connected && s->reading_mode == MODE_PAGE &&
        s->narration_state == 1U && !s->display_hidden && !s_call_ui.active &&
        !s->toc.open && !s->exit_sources && !s->exit_token;
}

static bool slide_receive(novel_reader_t *s, const uint8_t *data, uint32_t length)
{
    if (length < 11U || !s->session || read_u32(data + 2) != s->session) return false;
    const uint32_t token = read_u32(data + 6);
    const uint8_t part = data[10];
    if (!token) return false;
    if (part == SLIDE_CANCEL && length == 11U && token == s->slide_token) {
        slide_clear(s);
        return true;
    }
    if (!slide_allowed(s) || s->slide_ms) return false;
    if (part < SLIDE_PARTS && length == 11U + SLIDE_PART_BYTES) {
        if (part == 0U) {
            s->slide_token = token;
            s->slide_parts = 0;
        }
        if (token != s->slide_token || part != s->slide_parts) return false;
        s->libc->memcpy(slide_data + 64U + part * SLIDE_PART_BYTES, data + 11, SLIDE_PART_BYTES);
        ++s->slide_parts;
        (void)slide_ack(s, part);
        return true;
    }
    if (part != SLIDE_SHOW || length != 11U || token != s->slide_token ||
        s->slide_parts != SLIDE_PARTS) return false;
    gm_plugin_lvgl_obj_t *hint = s->ui->label_create(s->slide_panel);
    if (!hint || !slide_ack(s, SLIDE_SHOW)) { slide_clear(s); return false; }
    s->ui->obj_set_size(s->slide_panel, s->display_width, 48);
    s->ui->obj_set_pos(s->slide_panel, 0, (int16_t)(s->display_height - 48));
    s->ui->label_set_text(hint, s->chinese ? "即将显示插图" : "Illustration coming up");
    s->ui->style_set(hint, GM_PLUGIN_LVGL_STYLE_TEXT_COLOR, color(0xffU), GM_PLUGIN_LVGL_SELECTOR_MAIN);
    s->ui->obj_align(hint, GM_PLUGIN_LVGL_ALIGN_CENTER, 0, 0);
    s->ui->obj_clear_flag(s->slide_panel, GM_PLUGIN_LVGL_FLAG_HIDDEN);
    s->slide_ms = SLIDE_NOTICE_MS;
    return true;
}

static void slide_tick(novel_reader_t *s, uint32_t elapsed)
{
    if (!s->slide_token) return;
    if (!slide_allowed(s)) { slide_clear(s); return; }
    if (!s->slide_ms) return;
    if (elapsed < s->slide_ms) { s->slide_ms -= elapsed; return; }
    if (s->slide_visible) { slide_clear(s); return; }
    s->ui->obj_clean(s->slide_panel);
    for (unsigned i = 0; i < 16U; ++i) {
        uint8_t *entry = slide_data + i * 4U;
        entry[0] = entry[1] = entry[2] = (uint8_t)(i * 17U);
        entry[3] = 255U;
    }
    const gm_plugin_lvgl_image_dsc_t frame = {
        .struct_size = sizeof(frame), .width = SLIDE_WIDTH, .height = SLIDE_HEIGHT,
        .format = GM_PLUGIN_LVGL_IMAGE_INDEXED_4BIT,
        .data = slide_data, .data_size = sizeof(slide_data),
    };
    s->ui->obj_set_size(s->slide_panel, s->display_width, s->display_height);
    s->ui->obj_set_pos(s->slide_panel, 0, 0);
    gm_plugin_lvgl_obj_t *image = s->ui->image_create(s->slide_panel, &frame);
    if (!image) { slide_clear(s); return; }
    s->ui->obj_align(image, GM_PLUGIN_LVGL_ALIGN_CENTER, 0, 0);
    s->slide_visible = true;
    s->slide_ms = SLIDE_DURATION_MS;
}

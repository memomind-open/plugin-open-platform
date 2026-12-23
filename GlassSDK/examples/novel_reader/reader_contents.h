/* Included by novel_reader.c. Keep title data separate from the retained reading pages. */
static gm_plugin_lvgl_obj_t *toc_label(novel_reader_t *s, int x, int y, int width,
                                       uint8_t shade, uint8_t align)
{
    const gm_plugin_lvgl_api_t *ui = s->ui;
    gm_plugin_lvgl_obj_t *o = ui->label_create(s->toc.panel);
    if (!o) return 0;
    gm_plugin_lvgl_style_value_t font = {0};
    font.ptr = ui->font_default;
    ui->style_set(o, GM_PLUGIN_LVGL_STYLE_TEXT_FONT, font, GM_PLUGIN_LVGL_SELECTOR_MAIN);
    ui->style_set(o, GM_PLUGIN_LVGL_STYLE_TEXT_ALIGN, number(align), GM_PLUGIN_LVGL_SELECTOR_MAIN);
    ui->style_set(o, GM_PLUGIN_LVGL_STYLE_TEXT_COLOR, color(shade), GM_PLUGIN_LVGL_SELECTOR_MAIN);
    ui->label_set_long_mode(o, GM_PLUGIN_LVGL_LABEL_CLIP);
    ui->obj_set_size(o, width, ui->font_get_line_height(ui->font_default));
    ui->obj_set_pos(o, x, y);
    return o;
}

static gm_plugin_lvgl_obj_t *toc_icon(novel_reader_t *s, const gm_plugin_lvgl_point_t *points,
                                      uint16_t count, int width)
{
    const gm_plugin_lvgl_api_t *ui = s->ui;
    gm_plugin_lvgl_obj_t *o = ui->line_create(s->toc.panel);
    if (!o) return 0;
    ui->style_set(o, GM_PLUGIN_LVGL_STYLE_LINE_COLOR, color(0xff), GM_PLUGIN_LVGL_SELECTOR_MAIN);
    ui->style_set(o, GM_PLUGIN_LVGL_STYLE_LINE_WIDTH, number(width), GM_PLUGIN_LVGL_SELECTOR_MAIN);
    ui->obj_set_size(o, ICON_SIZE, ICON_SIZE);
    ui->line_set_points(o, points, count);
    return o;
}

static int toc_row_y(novel_reader_t *s, int row)
{
    int height = s->ui->font_get_line_height(s->ui->font_default);
    int top = height + 20;
    return top + (s->display_height - 2 * top) * (2 * row + 1) / (2 * (int)TOC_ROWS);
}

static bool toc_create(novel_reader_t *s)
{
    static const gm_plugin_lvgl_point_t arrow[] = {{4,3},{14,10},{4,17}};
    static const gm_plugin_lvgl_point_t dot[] = {
        {8,6},{12,6},{14,8},{6,8},{5,10},{15,10},{14,12},{6,12},{8,14},{12,14}
    };
    static const gm_plugin_lvgl_point_t flag[] = {{4,2},{16,2},{16,17},{10,13},{4,17},{4,2}};
    contents_t *m = &s->toc;
    int h = s->ui->font_get_line_height(s->ui->font_default);
    int w = s->viewport_width;
    m->panel = s->ui->obj_create(s->root);
    if (!m->panel) return false;
    s->ui->obj_add_flag(m->panel, GM_PLUGIN_LVGL_FLAG_HIDDEN);
    style_black_panel(s, m->panel);
    s->ui->obj_set_size(m->panel, s->display_width, s->display_height);
    s->ui->obj_set_pos(m->panel, 0, 0);
    m->heading = toc_label(s, SIDE_MARGIN, 8, 160, 255, GM_PLUGIN_LVGL_TEXT_ALIGN_LEFT);
    m->counter = toc_label(s, SIDE_MARGIN + 160, 8, w - 160, 190, GM_PLUGIN_LVGL_TEXT_ALIGN_RIGHT);
    m->hint = toc_label(s, SIDE_MARGIN, s->display_height - h - 8, w, 180, GM_PLUGIN_LVGL_TEXT_ALIGN_CENTER);
    m->cursor = toc_icon(s, arrow, 3, 3);
    m->dot = toc_icon(s, dot, sizeof(dot)/sizeof(dot[0]), 3);
    if (!m->heading || !m->counter || !m->hint || !m->cursor || !m->dot) return false;
    for (unsigned i = 0; i < TOC_ROWS; ++i) {
        int y = toc_row_y(s, i);
        m->titles[i] = toc_label(s, SIDE_MARGIN + 28, y - h/2, w - 88, 115, GM_PLUGIN_LVGL_TEXT_ALIGN_LEFT);
        m->marks[i] = toc_icon(s, flag, 6, 2);
        if (!m->titles[i] || !m->marks[i]) return false;
        s->ui->label_set_long_mode(m->titles[i], GM_PLUGIN_LVGL_LABEL_DOT);
        s->ui->obj_set_pos(m->marks[i], SIDE_MARGIN + w - 20, y - 10);
    }
    return true;
}

static const char *toc_hint(const novel_reader_t *s)
{
    bool zh = s->chinese;
    switch (s->toc.source) {
    case KEYS_MOUSE: return zh ? "滚轮选择   左键确认   右键返回" : "Wheel: move   Left: open   Right: back";
    case KEYS_PAD: return zh ? "方向键选择   A 确认   B 返回" : "D-pad: move   A: open   B: back";
    case KEYS_NAV: return zh ? "上下选择   左右翻页   确认   返回" : "Up/down: move   Enter: open   Back";
    case KEYS_PAGER: return zh ? "短按选择   长按下确认   长按上返回" : "Tap: move   Hold next: open   Prev: back";
    default: return zh ? "单击下移   双击上移   三击确认   长按返回" : "1: down   2: up   3: open   Hold: back";
    }
}

static void toc_show(novel_reader_t *s, gm_plugin_lvgl_obj_t *o, bool show)
{
    if (show) s->ui->obj_clear_flag(o, GM_PLUGIN_LVGL_FLAG_HIDDEN);
    else s->ui->obj_add_flag(o, GM_PLUGIN_LVGL_FLAG_HIDDEN);
}

static void toc_render(novel_reader_t *s)
{
    contents_t *m = &s->toc;
    const gm_plugin_lvgl_api_t *ui = s->ui;
    char counter[32];
    counter[0] = 0;
    uint32_t top = m->selected > 2 ? m->selected - 2 : 0;
    if (m->total <= TOC_ROWS) top = 0;
    else if (top > m->total - TOC_ROWS) top = m->total - TOC_ROWS;
    if (m->total) s->libc->snprintf(counter, sizeof(counter), "%u / %u",
                                    (unsigned)(m->selected + 1), (unsigned)m->total);
    ui->label_set_text(m->heading, s->chinese ? "目录" : "Contents");
    ui->label_set_text(m->counter, counter);
    ui->label_set_text(m->hint, toc_hint(s));
    toc_show(s, m->cursor, false);
    toc_show(s, m->dot, false);
    for (unsigned i = 0; i < TOC_ROWS; ++i) {
        uint32_t index = top + i;
        uint32_t slot = index - m->first;
        bool available = slot < m->count && !m->error_ms && m->pending != TOC_SELECT;
        bool selected = available && index == m->selected;
        const char *title = available ? m->labels[slot] : "";
        if (i == 2 && m->error_ms) title = s->chinese ? "目录加载失败" : "Contents unavailable";
        else if (i == 2 && (!m->total || m->pending == TOC_SELECT))
            title = s->chinese ? "正在加载..." : "Loading...";
        else if (!available && index < m->total && m->pending == TOC_PAGE) title = "...";
        ui->label_set_text(m->titles[i], title);
        ui->style_set(m->titles[i], GM_PLUGIN_LVGL_STYLE_TEXT_COLOR,
                      color(selected || !available ? 255 : 115), GM_PLUGIN_LVGL_SELECTOR_MAIN);
        toc_show(s, m->marks[i], available && m->marked[slot]);
        int y = toc_row_y(s, i) - 10;
        if (selected) {
            ui->obj_set_pos(m->cursor, SIDE_MARGIN, y);
            toc_show(s, m->cursor, true);
        }
        if (available && index == m->current) {
            ui->obj_set_pos(m->dot, SIDE_MARGIN + s->viewport_width - 48, y);
            toc_show(s, m->dot, true);
        }
    }
    toc_show(s, m->panel, true);
}

static bool toc_send(novel_reader_t *s, toc_op_t op, uint32_t value)
{
    uint8_t data[15] = {PROTOCOL_VERSION, EVENT_CONTENTS};
    if (!s->connected || !s->session) return false;
    write_u32(data + 2, s->session);
    data[6] = (uint8_t)op;
    write_u32(data + 7, s->toc.token);
    write_u32(data + 11, value);
    return s->host->bt_send(READER_EVENT_CHANNEL, data, sizeof(data)) == GM_PLUGIN_OK;
}

static void toc_hide(novel_reader_t *s)
{
    contents_t *m = &s->toc;
    if (!m->open) return;
    m->open = false;
    s->keys.held_key = 0;
    s->keys.mouse_ms = 0;
    m->pending = 0;
    m->count = 0;
    m->total = m->current = m->selected = m->first = 0;
    m->idle_ms = m->keep_ms = m->pending_ms = m->error_ms = 0;
    toc_show(s, m->panel, false);
    s->libc->memset(m->labels, 0, sizeof(m->labels));
    for (unsigned i = 0; i < TOC_ROWS; ++i) s->ui->label_set_text(m->titles[i], "");
    if (s->active && s->page_type[s->current_page] == PAGE_IMAGE)
        s_call_ui.redraw_pending = true;
}

static void toc_cancel(novel_reader_t *s)
{
    if (s->connected && s->session && !toc_send(s, TOC_CANCEL, 0)) {
        s->toc.cancel_retries = 5;
        s->toc.cancel_delay = 200;
    }
    toc_hide(s);
}

static void toc_fail(novel_reader_t *s)
{
    s->toc.pending = 0;
    s->toc.error_ms = 1600;
    toc_render(s);
}

static void toc_request(novel_reader_t *s, toc_op_t op, uint32_t value)
{
    s->toc.requested = value;
    s->toc.pending = op;
    s->toc.pending_ms = op == TOC_SELECT ? 10000 : 4000;
    if (!toc_send(s, op, value)) toc_fail(s);
}

static void toc_open(novel_reader_t *s, key_source_t source)
{
    contents_t *m = &s->toc;
    if (m->open || !m->panel) return;
    slide_clear(s);
    m->cancel_retries = 0;
    if (!++m->token) ++m->token;
    s->keys.held_key = 0;
    s->keys.mouse_ms = 0;
    m->source = source;
    m->open = true;
    uint32_t end = visible_end(s);
    toc_render(s);
    if (!s->session || !s->active) { toc_fail(s); return; }
    toc_request(s, TOC_OPEN, end ? end - 1 : visible_offset(s));
}

static void toc_prefetch(novel_reader_t *s)
{
    contents_t *m = &s->toc;
    if (m->pending || m->error_ms || m->count == m->total) return;
    if ((m->first && m->selected < m->first + 4) ||
        (m->first + m->count < m->total && m->selected >= m->first + m->count - 4))
        toc_request(s, TOC_PAGE, m->selected);
}

static void toc_move(novel_reader_t *s, int step)
{
    contents_t *m = &s->toc;
    if (!m->total || m->pending == TOC_SELECT || m->error_ms) return;
    if (step < 0) m->selected -= m->selected < (uint32_t)-step ? m->selected : (uint32_t)-step;
    else m->selected += m->total - 1 - m->selected < (uint32_t)step ?
                        m->total - 1 - m->selected : (uint32_t)step;
    toc_prefetch(s);
    toc_render(s);
}

static void toc_tick(novel_reader_t *s, uint32_t elapsed)
{
    contents_t *m = &s->toc;
    if (m->error_ms) {
        if (elapsed >= m->error_ms) toc_cancel(s);
        else m->error_ms -= elapsed;
        return;
    }
    if (m->pending) {
        if (elapsed >= m->pending_ms) { toc_fail(s); return; }
        m->pending_ms -= elapsed;
    }
    if (!s_call_ui.active) {
        if (elapsed >= 30000 - m->idle_ms) { toc_cancel(s); return; }
        m->idle_ms += elapsed;
    }
    if (elapsed >= 12000 - m->keep_ms) {
        m->keep_ms = 0;
        (void)toc_send(s, TOC_KEEP, 0);
    } else m->keep_ms += elapsed;
}

static bool toc_receive(novel_reader_t *s, const uint8_t *data, uint32_t len)
{
    contents_t *m = &s->toc;
    if (!m->open || (m->pending != TOC_OPEN && m->pending != TOC_PAGE) ||
        len < 23 || read_u32(data + 2) != s->session || read_u32(data + 6) != m->token)
        return false;
    uint32_t total = read_u32(data + 10), active = read_u32(data + 14);
    uint32_t first = read_u32(data + 18), count = data[22];
    if (!total || total > s->total_bytes || active >= total ||
        count != (total < TOC_CACHE ? total : TOC_CACHE) || first > total - count) return false;
    uint32_t center = m->pending == TOC_OPEN ? active : m->requested;
    uint32_t expected = center > 7 ? center - 7 : 0;
    if (expected > total - count) expected = total - count;
    if (first != expected || (m->total && (total != m->total || active != m->current))) return false;
    /* Validate the whole response before touching the visible cache. */
    uint32_t pos = 23;
    for (uint32_t i = 0; i < count; ++i) {
        if (pos + 2 > len || data[pos] > 1 || !data[pos + 1] || data[pos + 1] > TOC_TITLE) return false;
        pos += 2 + data[pos + 1];
    }
    if (pos != len) return false;
    pos = 23;
    for (uint32_t i = 0; i < count; ++i) {
        m->marked[i] = data[pos++] != 0;
        uint8_t n = data[pos++];
        s->libc->memcpy(m->labels[i], data + pos, n);
        m->labels[i][n] = 0;
        pos += n;
    }
    if (m->pending == TOC_OPEN) m->selected = active;
    m->total = total;
    m->first = first;
    m->count = (uint8_t)count;
    m->current = active;
    m->pending = 0;
    toc_prefetch(s);
    toc_render(s);
    return true;
}

static bool toc_jump(novel_reader_t *s, const uint8_t *data, uint32_t len)
{
    if (!s->toc.open || s->toc.pending != TOC_SELECT || len <= 22 || len > 22 + WINDOW_BYTES ||
        read_u32(data + 2) != s->session || read_u32(data + 6) != s->toc.token ||
        data[10] > 2 || data[11] != PROTOCOL_VERSION || data[12] != COMMAND_WINDOW || data[21] > 1)
        return false;
    uint32_t next = read_u32(data + 13), offset = read_u32(data + 17);
    if (!next || next == s->session || offset >= s->total_bytes || len - 22 > s->total_bytes - offset ||
        (!data[21] && len - 22 < WINDOW_GUARD_BYTES)) return false;
    uint8_t range = s->progress_range;
    reset_private_data(s);
    s->session = next;
    s->progress_range = range;
    s->resume_offset = offset;
    s->current_page = 0;
    s->narration_state = data[10];
    if (s->narration_state) s->playing = 0;
    if (!s->playing && s->narration_state != 1) show_notice(s, ICON_PAUSE);
    return handle_window(s, data + 11, len - 11);
}

static void toc_confirm(novel_reader_t *s)
{
    contents_t *m = &s->toc;
    if (m->pending == TOC_SELECT || m->error_ms || m->selected - m->first >= m->count) return;
    toc_request(s, TOC_SELECT, m->selected);
    toc_render(s);
}

static bool toc_button(novel_reader_t *s, gm_plugin_button_t button,
                       gm_plugin_button_action_t action, key_source_t source)
{
    contents_t *m = &s->toc;
    if (action == GM_PLUGIN_BUTTON_ACTION_RELEASE) return true;
    m->idle_ms = 0;
    if (m->source != source) {
        m->source = source;
        s->ui->label_set_text(m->hint, toc_hint(s));
    }
    if (button == GM_PLUGIN_BUTTON_PRIMARY) {
        switch (action) {
        case GM_PLUGIN_BUTTON_ACTION_SINGLE: toc_move(s, 1); break;
        case GM_PLUGIN_BUTTON_ACTION_DOUBLE: toc_move(s, -1); break;
        case GM_PLUGIN_BUTTON_ACTION_TRIPLE: toc_confirm(s); break;
        case GM_PLUGIN_BUTTON_ACTION_LONG:
        case GM_PLUGIN_BUTTON_ACTION_VERY_LONG:
            s->keys.suppress_hold = true;
            toc_cancel(s);
            break;
        default: break;
        }
    } else if (action == GM_PLUGIN_BUTTON_ACTION_TRIGGER) {
        switch (button) {
        case GM_PLUGIN_BUTTON_UP: case GM_PLUGIN_BUTTON_SCROLL_UP: toc_move(s, -1); break;
        case GM_PLUGIN_BUTTON_DOWN: case GM_PLUGIN_BUTTON_SCROLL_DOWN: toc_move(s, 1); break;
        case GM_PLUGIN_BUTTON_LEFT: case GM_PLUGIN_BUTTON_PAGE_UP: toc_move(s, -5); break;
        case GM_PLUGIN_BUTTON_RIGHT: case GM_PLUGIN_BUTTON_PAGE_DOWN: toc_move(s, 5); break;
        case GM_PLUGIN_BUTTON_BACK: toc_cancel(s); break;
        case GM_PLUGIN_BUTTON_HOME: begin_exit(s); break;
        default: break;
        }
    }
    return true;
}

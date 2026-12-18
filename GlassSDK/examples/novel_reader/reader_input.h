/* One dispatch path for host buttons and optional Input extension events.
 * A subscribed HOGP class replaces the corresponding cooked accessory events. */
static void navigation(novel_reader_t *s, gm_plugin_button_t key, key_source_t source)
{
    reader_button(s, key, GM_PLUGIN_BUTTON_ACTION_TRIGGER, source);
}

static void primary(novel_reader_t *s, gm_plugin_button_action_t action, key_source_t source)
{
    reader_button(s, GM_PLUGIN_BUTTON_PRIMARY, action, source);
}

static void menu_key(novel_reader_t *s, key_source_t source)
{
    if (s->toc.open) toc_cancel(s);
    else primary(s, GM_PLUGIN_BUTTON_ACTION_TRIPLE, source);
}

static void select_key(novel_reader_t *s, key_source_t source)
{
    primary(s, s->toc.open ? GM_PLUGIN_BUTTON_ACTION_TRIPLE : GM_PLUGIN_BUTTON_ACTION_SINGLE, source);
}

static void input_tick(novel_reader_t *s, uint32_t elapsed)
{
    reader_keys_t *keys = &s->keys;
    if (keys->mouse_ms) {
        if (elapsed >= keys->mouse_ms) {
            keys->mouse_ms = 0;
            if (!s->toc.open) select_key(s, KEYS_MOUSE);
        } else keys->mouse_ms -= elapsed;
    }
    if (keys->held_key) {
        if (elapsed >= 5000 - keys->held_ms) keys->held_key = 0;
        else keys->held_ms += elapsed;
    }
}

static void pager_key(novel_reader_t *s, const gm_plugin_input_event_t *e)
{
    reader_keys_t *keys = &s->keys;
    if (e->phase == GM_PLUGIN_INPUT_PHASE_DOWN) {
        keys->held_key = e->key;
        keys->held_ms = 0;
        keys->held_since = e->timestamp_ms;
        return;
    }
    if (keys->held_key != e->key || e->phase != GM_PLUGIN_INPUT_PHASE_UP) return;
    bool prev = e->key == GM_PLUGIN_INPUT_KEY_PREV || e->key == GM_PLUGIN_INPUT_KEY_PAGE_UP;
    keys->held_key = 0;
    uint32_t duration = keys->held_since && e->timestamp_ms ?
                        e->timestamp_ms - keys->held_since : keys->held_ms;
    if (duration >= 600) {
        if (prev) menu_key(s, KEYS_PAGER);
        else select_key(s, KEYS_PAGER);
    } else if (s->toc.open) {
        navigation(s, prev ? GM_PLUGIN_BUTTON_UP : GM_PLUGIN_BUTTON_DOWN, KEYS_PAGER);
    } else navigation(s, prev ? GM_PLUGIN_BUTTON_PAGE_UP : GM_PLUGIN_BUTTON_PAGE_DOWN, KEYS_PAGER);
}

static void reader_input(void *context, const gm_plugin_input_event_t *e)
{
    novel_reader_t *s = context;
    gm_plugin_input_classes_t type = gm_plugin_input_event_class(e);
    if (!type || s_call_ui.active || s->exit_token || s->exit_sources) return;
    if (e->phase == GM_PLUGIN_INPUT_PHASE_CANCEL) {
        s->libc->memset(&s->keys, 0, sizeof(s->keys));
        return;
    }
    if (type == GM_PLUGIN_INPUT_CLASS_REL) {
        if (e->phase != GM_PLUGIN_INPUT_PHASE_MOVE || !e->value) return;
        if (e->key == GM_PLUGIN_INPUT_KEY_REL_WHEEL)
            navigation(s, e->value > 0 ? GM_PLUGIN_BUTTON_SCROLL_UP : GM_PLUGIN_BUTTON_SCROLL_DOWN, KEYS_MOUSE);
        else if (e->key == GM_PLUGIN_INPUT_KEY_REL_HWHEEL)
            navigation(s, e->value > 0 ? GM_PLUGIN_BUTTON_RIGHT : GM_PLUGIN_BUTTON_LEFT, KEYS_MOUSE);
        return;
    }
    if (type == GM_PLUGIN_INPUT_CLASS_ABS) {
        bool x = e->key == GM_PLUGIN_INPUT_KEY_ABS_HAT_X;
        if (!x && e->key != GM_PLUGIN_INPUT_KEY_ABS_HAT_Y) return;
        int8_t *last = x ? &s->keys.hat_x : &s->keys.hat_y;
        int8_t dir = (e->value > 0) - (e->value < 0);
        if (*last == dir) return;
        *last = dir;
        if (dir) navigation(s, x ? (dir > 0 ? GM_PLUGIN_BUTTON_RIGHT : GM_PLUGIN_BUTTON_LEFT)
                                : (dir > 0 ? GM_PLUGIN_BUTTON_DOWN : GM_PLUGIN_BUTTON_UP), KEYS_PAD);
        return;
    }
    if (type != GM_PLUGIN_INPUT_CLASS_KEY) return;
    if (e->key == GM_PLUGIN_INPUT_KEY_PREV || e->key == GM_PLUGIN_INPUT_KEY_NEXT ||
        (e->source != GM_PLUGIN_INPUT_SOURCE_KEYBOARD && e->source != GM_PLUGIN_INPUT_SOURCE_GAMEPAD &&
         (e->key == GM_PLUGIN_INPUT_KEY_PAGE_UP || e->key == GM_PLUGIN_INPUT_KEY_PAGE_DOWN))) {
        pager_key(s, e);
        return;
    }
    if (e->phase != GM_PLUGIN_INPUT_PHASE_DOWN && e->phase != GM_PLUGIN_INPUT_PHASE_REPEAT) return;
    key_source_t source = e->source == GM_PLUGIN_INPUT_SOURCE_GAMEPAD ? KEYS_PAD : KEYS_NAV;
    switch (e->key) {
    case GM_PLUGIN_INPUT_KEY_UP: navigation(s, GM_PLUGIN_BUTTON_UP, source); return;
    case GM_PLUGIN_INPUT_KEY_DOWN: navigation(s, GM_PLUGIN_BUTTON_DOWN, source); return;
    case GM_PLUGIN_INPUT_KEY_LEFT: navigation(s, GM_PLUGIN_BUTTON_LEFT, source); return;
    case GM_PLUGIN_INPUT_KEY_RIGHT: navigation(s, GM_PLUGIN_BUTTON_RIGHT, source); return;
    case GM_PLUGIN_INPUT_KEY_PAGE_UP: navigation(s, GM_PLUGIN_BUTTON_PAGE_UP, source); return;
    case GM_PLUGIN_INPUT_KEY_PAGE_DOWN: navigation(s, GM_PLUGIN_BUTTON_PAGE_DOWN, source); return;
    case GM_PLUGIN_INPUT_KEY_SCROLL_UP: navigation(s, GM_PLUGIN_BUTTON_SCROLL_UP, source); return;
    case GM_PLUGIN_INPUT_KEY_SCROLL_DOWN: navigation(s, GM_PLUGIN_BUTTON_SCROLL_DOWN, source); return;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_L1: navigation(s, GM_PLUGIN_BUTTON_PAGE_UP, KEYS_PAD); return;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_R1: navigation(s, GM_PLUGIN_BUTTON_PAGE_DOWN, KEYS_PAD); return;
    default: break;
    }
    if (e->phase != GM_PLUGIN_INPUT_PHASE_DOWN) return;
    switch (e->key) {
    case GM_PLUGIN_INPUT_KEY_MENU: menu_key(s, source); break;
    case GM_PLUGIN_INPUT_KEY_SELECT: select_key(s, source); break;
    case GM_PLUGIN_INPUT_KEY_BACK: navigation(s, GM_PLUGIN_BUTTON_BACK, source); break;
    case GM_PLUGIN_INPUT_KEY_HOME: navigation(s, GM_PLUGIN_BUTTON_HOME, source); break;
    case GM_PLUGIN_INPUT_KEY_PLAY_PAUSE:
        if (!s->toc.open) select_key(s, source);
        break;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_Y: menu_key(s, KEYS_PAD); break;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_A: select_key(s, KEYS_PAD); break;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_B: navigation(s, GM_PLUGIN_BUTTON_BACK, KEYS_PAD); break;
    case GM_PLUGIN_INPUT_KEY_GAMEPAD_X:
    case GM_PLUGIN_INPUT_KEY_DOUBLE:
        if (!s->toc.open) primary(s, GM_PLUGIN_BUTTON_ACTION_DOUBLE, source);
        break;
    case GM_PLUGIN_INPUT_KEY_MOUSE_MIDDLE: menu_key(s, KEYS_MOUSE); break;
    case GM_PLUGIN_INPUT_KEY_MOUSE_RIGHT: navigation(s, GM_PLUGIN_BUTTON_BACK, KEYS_MOUSE); break;
    case GM_PLUGIN_INPUT_KEY_MOUSE_LEFT:
        if (s->toc.open) select_key(s, KEYS_MOUSE);
        else if (s->keys.mouse_ms) {
            s->keys.mouse_ms = 0;
            primary(s, GM_PLUGIN_BUTTON_ACTION_DOUBLE, KEYS_MOUSE);
        } else s->keys.mouse_ms = 300;
        break;
    default: break;
    }
}

static void subscribe_reader_input(novel_reader_t *s)
{
    const gm_plugin_input_extension_api_t *api = 0;
    if (gm_plugin_input_get(s->host, &api) == GM_PLUGIN_OK &&
        api->subscribe(GM_PLUGIN_INPUT_CLASS_KEY | GM_PLUGIN_INPUT_CLASS_REL |
                       GM_PLUGIN_INPUT_CLASS_ABS, reader_input, s) == GM_PLUGIN_OK)
        s->input = api;
}

static void unsubscribe_reader_input(novel_reader_t *s)
{
    if (s->input) s->input->unsubscribe();
    s->input = 0;
}

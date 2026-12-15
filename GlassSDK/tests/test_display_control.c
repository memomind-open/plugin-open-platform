#define TEST_PLUGIN_SOURCE "../examples/display_control_lab/display_control_lab.c"
#define main existing_call_test
#include "test_examples_call.c"
#undef main

static int reported_brightness=6;
static gm_plugin_result_t set_result=GM_PLUGIN_OK;
static unsigned packets;
static gm_plugin_display_brightness_t get_brightness(void)
{ return (gm_plugin_display_brightness_t)reported_brightness; }
static gm_plugin_result_t set_brightness(gm_plugin_display_brightness_t value)
{ assert(value==6); return set_result; }
static gm_plugin_result_t capture(gm_plugin_bt_channel_t channel, const void *data, uint32_t size)
{
    const uint8_t *bytes=data;
    assert(channel==CONTROL_STATE_CHANNEL && size==12);
    assert(bytes[4]>=1 && bytes[4]<=10);
    packets++;
    return GM_PLUGIN_OK;
}

int main(void)
{
    assert(existing_call_test()==0);
    gm_plugin_host_api_t host={0};
    host.display_control.screen_is_on=t_screen;
    host.display_control.screen_turn_on=t_bool;
    host.display_control.auto_brightness_block=t_bool;
    host.display_control.brightness_get=get_brightness;
    host.display_control.brightness_set=set_brightness;
    host.display_control.distance_get=t_distance;
    host.display_control.height_get=t_height;
    host.display_control.distance_set=t_set_distance;
    host.display_control.height_set=t_set_height;
    host.bt_send=capture;
    display_lab_t lab={0}; lab.host=&host; lab.ui=&t_ui; lab.libc=&t_libc;
    read_current_state(&lab);
    assert(lab.brightness==6);
    lab.initial_screen_on=true; lab.initial_brightness=6;
    lab.initial_distance=lab.distance; lab.initial_height=lab.height;
    lab.brightness=9; lab.auto_brightness_blocked=true;
    assert(start_restore(&lab,1)==GM_PLUGIN_OK);
    reported_brightness=0; /* Firmware transition while restoring/releasing auto mode. */
    for (int i=0;i<10 && lab.restore_active;i++) restore_loop(&lab);
    assert(!lab.restore_active && lab.last_result==GM_PLUGIN_OK);
    assert(lab.brightness==6 && packets>0);
    reported_brightness=255; read_current_state(&lab); assert(lab.brightness==6);
    reported_brightness=-1; read_current_state(&lab); assert(lab.brightness==6);
    reported_brightness=7; read_current_state(&lab); assert(lab.brightness==7);
    /* Failed setters must not pretend the target was accepted. */
    lab.brightness=9; lab.auto_brightness_blocked=true; set_result=GM_PLUGIN_EIO;
    assert(start_restore(&lab,2)==GM_PLUGIN_OK);
    reported_brightness=0;
    for (int i=0;i<10 && lab.restore_active;i++) restore_loop(&lab);
    assert(!lab.restore_active && lab.last_result==GM_PLUGIN_EIO);
    assert(lab.brightness==9);
    host.struct_size=sizeof(host); host.abi_version=GM_PLUGIN_ABI_MIN_VERSION;
    host.capabilities=~(gm_plugin_capabilities_t)0;
    host.graphics.lvgl=&t_ui; host.display_get_info=t_info;
    host.extension_get=t_discover; host.app_exit=t_exit;
    host.imu_enable=t_imu_enable; host.locale_get=t_locale;
    gm_plugin_descriptor_t plugin={0}; plugin.struct_size=sizeof(plugin);
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_OK);
    t_old_firmware=false; t_active=false;
    reported_brightness=0;
    assert(plugin.on_start(plugin.context)==GM_PLUGIN_ESTATE);
    assert(!t_callback && !s_call_ui.root);
    reported_brightness=6;
    assert(plugin.on_start(plugin.context)==GM_PLUGIN_OK);
    assert(s_lab.initial_brightness==6);
    plugin.on_stop(plugin.context);
    reported_brightness=0;
    assert(plugin.on_start(plugin.context)==GM_PLUGIN_ESTATE);
    assert(!t_callback); /* A previous successful run is not a fresh reading. */
    puts("display control: transient invalid readings and restore failure passed");
    return 0;
}

/* Exercise the shipped plugin with the existing Host/call-UI fixture. */
#define TEST_PLUGIN_SOURCE "../examples/spatial_icons/spatial_icons.c"
#define SPATIAL_TEST_CHECKSUMS
#define main existing_call_test
#include "test_examples_call.c"
#undef main

static unsigned exits;
static const char *test_language="en";
static gm_plugin_result_t language_result=GM_PLUGIN_OK;
static gm_plugin_result_t test_locale(char *out)
{ strcpy(out,test_language); return language_result; }
static uint8_t guarded[144*72+2], front_image[144*72];
static void test_projection(void)
{
    assert(sp_sin(0)==0 && sp_sin(90)==1024 && sp_sin(180)==0 && sp_sin(270)==-1024);
    assert(decode(0));
    sp_render_3d(front_image,144,0,decoded);
    sp_render_3d(guarded+1,144,360,decoded);
    assert(memcmp(front_image,guarded+1,sizeof(front_image))==0);
    unsigned front_pixels=0, side_pixels=0;
    for (int angle=-360;angle<=360;angle++) {
        const int sizes[]={1,78,143,144};
        for (unsigned j=0;j<sizeof(sizes)/sizeof(sizes[0]);j++) {
            int size=sizes[j], bytes=size*((size+1)/2);
            memset(guarded,0xa5,sizeof(guarded));
            sp_render_3d(guarded+1,size,angle,decoded);
            assert(guarded[0]==0xa5 && guarded[bytes+1]==0xa5);
            if (size==144 && (angle==0 || angle==90)) {
                unsigned count=0;
                for (int k=1;k<=bytes;k++) count+=(guarded[k]>>4)!=0, count+=(guarded[k]&15)!=0;
                if (angle==0) front_pixels=count; else side_pixels=count;
            }
        }
    }
    assert(side_pixels>0 && side_pixels<front_pixels/3);
}
static void count_exit(void) { ++exits; }
static gm_plugin_lvgl_obj_t *fail_create(gm_plugin_lvgl_obj_t *parent)
{ (void)parent; return NULL; }
static gm_plugin_result_t fail_source(gm_plugin_lvgl_obj_t *o, const gm_plugin_lvgl_image_dsc_t *d)
{ (void)o; (void)d; return GM_PLUGIN_ENOMEM; }
static void tick_to_rest(void)
{
    for (unsigned n=0; scene.motion.animating && n<200; n++) loop(NULL,40);
    assert(!scene.motion.animating);
}
static void press(uint16_t button, uint16_t action)
{
    gm_plugin_event_t e={0}; e.type=GM_PLUGIN_EVENT_BUTTON;
    e.data.button.button=button; e.data.button.action=action;
    assert(event(NULL,&e));
}
int main(void)
{
    assert(existing_call_test()==0);
    assert(t_sends==0); /* This standalone demo does not require a phone. */
    for (int i=0;i<6;i++) {
        assert(decode(i));
        uint32_t sum=2166136261U;
        for (unsigned j=0;j<sizeof(decoded);j++) sum=(sum^decoded[j])*16777619U;
        assert(sum==spatial_checksums[i]);
    }
    assert(!decode(-1) && !decode(6));
    test_projection();
    for (int d=-1;d<=1;d+=2) {
        sp_motion_t m={0}; sp_start(&m,d);
        for (int ms=0;ms<1200;ms+=10) {
            int count=0;
            for (int i=0;i<6;i++) {
                sp_pose_t p=sp_pose(&m,i);
                count+=p.visible;
                assert(p.angle>-360 && p.angle<360 && p.size>=78 && p.size<=144);
            }
            assert(count==3); sp_tick(&m,10);
        }
        assert(m.selected==sp_wrap(d) && !m.animating);
    }
    gm_plugin_host_api_t host={0}; gm_plugin_descriptor_t plugin={0};
    host.struct_size=sizeof(host); host.abi_version=GM_PLUGIN_ABI_MIN_VERSION;
    host.capabilities=~(gm_plugin_capabilities_t)0;
    host.graphics.lvgl=&t_ui; host.display_get_info=t_info;
    host.extension_get=t_discover; host.app_exit=count_exit;
    plugin.struct_size=sizeof(plugin);
    host.capabilities=0;
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_ENOTSUP);
    host.capabilities=GM_PLUGIN_CAP_BUTTON;
    uint32_t saved_version=t_ui.api_version;
    t_ui.api_version=GM_PLUGIN_VERSION(1,0);
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_ENOTSUP);
    t_ui.api_version=saved_version;
    t_ui.image_create=NULL;
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_ENOTSUP);
    t_ui.image_create=t_image;
    assert(gm_plugin_entry(&host,&plugin)==GM_PLUGIN_OK);
    t_active=false; t_old_firmware=false;
    t_ui.label_create=fail_create;
    assert(start(NULL)==GM_PLUGIN_ENOMEM);
    assert(!scene.started && !scene.root && !t_callback);
    t_ui.label_create=t_create;
    assert(start(NULL)==GM_PLUGIN_OK); tick_to_rest();
    assert(scene.language==0);
    host.capabilities|=GM_PLUGIN_CAP_LOCALE; host.locale_get=test_locale;
    test_language="zh-CN"; loop(NULL,1000); assert(scene.language==1 && !scene.text_dirty);
    test_language="ZH_tw"; loop(NULL,1000); assert(scene.language==1);
    t_notify(true); test_language="en-US"; loop(NULL,1000);
    assert(scene.language==0 && scene.text_dirty);
    t_notify(false); loop(NULL,40); assert(!scene.text_dirty);
    test_language="zh"; loop(NULL,1000); assert(scene.language==1);
    test_language="ja-JP"; loop(NULL,1000); assert(scene.language==0);
    test_language="zh"; language_result=GM_PLUGIN_ESTATE; loop(NULL,1000);
    assert(scene.language==0);
    language_result=GM_PLUGIN_OK; host.locale_get=NULL; loop(NULL,1000);
    assert(scene.language==0);
    host.locale_get=test_locale; suspend(NULL); resume(NULL); loop(NULL,40);
    assert(scene.language==1);
    assert(scene.motion.selected==0);
    for (int i=0;i<6;i++) {
        press(GM_PLUGIN_BUTTON_RIGHT,GM_PLUGIN_BUTTON_ACTION_TRIGGER); tick_to_rest();
        assert(scene.motion.selected==(i+1)%6);
    }
    press(GM_PLUGIN_BUTTON_LEFT,GM_PLUGIN_BUTTON_ACTION_TRIGGER); tick_to_rest();
    assert(scene.motion.selected==5);
    press(GM_PLUGIN_BUTTON_PRIMARY,GM_PLUGIN_BUTTON_ACTION_DOUBLE);
    loop(NULL,40); uint32_t elapsed=scene.motion.elapsed;
    suspend(NULL); loop(NULL,100); assert(scene.motion.elapsed==elapsed);
    resume(NULL); tick_to_rest(); assert(scene.motion.selected==5);
    for (int i=0;i<20;i++) press(GM_PLUGIN_BUTTON_PRIMARY,GM_PLUGIN_BUTTON_ACTION_SINGLE);
    assert(scene.motion.queued==5); tick_to_rest(); assert(scene.motion.selected==5);
    for (int i=0;i<6;i++) {
        assert(raster(i,23,143,15));
        assert(scene.sprites[i].descriptor.data_size==64+72*143);
    }
    press(GM_PLUGIN_BUTTON_PRIMARY,GM_PLUGIN_BUTTON_ACTION_LONG); assert(exits==1);
    stop(NULL); stop(NULL); assert(!t_callback && !scene.root);
    assert(start(NULL)==GM_PLUGIN_OK);
    t_ui.image_set_source=fail_source;
    loop(NULL,80); assert(exits==2 && !scene.started && !t_callback);
    t_ui.image_set_source=t_source;
    assert(start(NULL)==GM_PLUGIN_OK); stop(NULL);
    puts("spatial icons: assets, motion, input, lifecycle and failures passed");
    return 0;
}

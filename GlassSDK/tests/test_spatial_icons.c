/* Exercise the shipped plugin with the existing Host/call-UI fixture. */
#define TEST_PLUGIN_SOURCE "../examples/spatial_icons/spatial_icons.c"
#define SPATIAL_TEST_CHECKSUMS
#define main existing_call_test
#include "test_examples_call.c"
#undef main

static unsigned exits;
static unsigned imu_calls;
static gm_plugin_result_t unused_imu_enable(gm_plugin_imu_modes_t mode)
{ (void)mode; ++imu_calls; return GM_PLUGIN_OK; }
static gm_plugin_result_t unused_imu_read(gm_plugin_imu_sample_t *sample)
{ (void)sample; ++imu_calls; return GM_PLUGIN_EBUSY; }
static const char *test_language="en";
static gm_plugin_result_t language_result=GM_PLUGIN_OK;
static gm_plugin_result_t test_locale(char *out)
{ strcpy(out,test_language); return language_result; }
static uint8_t guarded[144*72+2], front_image[144*72];
static void test_projection(void)
{
    /* A half-pixel-shifted wall must have fractional edges and a solid core. */
    memset(sp_depth,0,sizeof(sp_depth)); memset(front_image,0,sizeof(front_image));
    sp_quad(front_image,16,(sp_vertex_t){24,24,128},(sp_vertex_t){104,24,128},
        (sp_vertex_t){104,104,128},(sp_vertex_t){24,104,128},12);
    assert((front_image[1*8+1/2]&15)==3); /* Quarter coverage at the corner. */
    assert((front_image[3*8+1/2]&15)==6); /* Half coverage at the edge. */
    assert((front_image[3*8+3/2]&15)==12);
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
    /* V11 extrudes only the opaque contour, leaving a narrow edge-on solid. */
    assert(front_pixels>0 && side_pixels>0 && side_pixels<front_pixels/2);
    memset(decoded,0,sizeof(decoded));
    for (int angle=0;angle<360;angle+=15) {
        sp_render_3d(guarded+1,144,angle,decoded);
        for (unsigned i=1;i<=sizeof(front_image);i++)
            assert(guarded[i]==0); /* No background, border or side wall. */
    }
    decoded[0]=0x0f;
    assert(sp_sample(decoded,8,8)==0);
    assert(sp_sample(decoded,24,8)==15);
    assert(sp_sample(decoded,16,8)==8); /* Bilinear midpoint, not nearest. */
    for (int icon=0;icon<6;icon++) {
        assert(decode(icon));
        for (int angle=0;angle<360;angle+=15) {
            memset(guarded,0xa5,sizeof(guarded));
            sp_render_3d(guarded+1,144,angle,decoded);
            assert(guarded[0]==0xa5 && guarded[sizeof(guarded)-1]==0xa5);
            /* Empty corners stay transparent; no card or enclosing box. */
            assert(guarded[1]==0 && guarded[sizeof(guarded)-2]==0);
        }
    }
    assert(decode(0));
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
    assert(sp_arc_y(0)<sp_arc_y(60));
    assert(sp_arc_y(600)<sp_arc_y(540));
    assert(sp_arc_y(-60)<sp_arc_y(0));
    assert(sp_arc_y(660)<sp_arc_y(600));
    for (int d=-1;d<=1;d+=2) {
        sp_motion_t m={0}; sp_start(&m,d);
        for (int ms=0;ms<1200;ms+=10) {
            int count=0;
            for (int i=0;i<SP_COUNT;i++) {
                sp_pose_t p=sp_pose(&m,i);
                count+=p.visible;
                assert(p.angle>-360 && p.angle<360 && p.size>=56 && p.size<=120);
                assert(p.y==205-(p.x-300)*(p.x-300)/720);
                /* Entering/exiting icons are intentionally clipped offscreen. */
                if (p.x>=60 && p.x<=540)
                    assert(p.y-p.size/2>=0 && p.y+p.size/2+60<=350);
                sp_motion_t next=m; sp_tick(&next,10);
                sp_pose_t q=sp_pose(&next,i);
                if (p.visible && q.visible)
                    assert(abs(p.x-q.x)<25 && abs(p.y-q.y)<35);
            }
            assert(count==5); sp_tick(&m,10);
        }
        assert(m.selected==sp_wrap(d) && !m.animating);
        int visible=0;
        for (int i=0;i<SP_COUNT;i++) {
            sp_pose_t p=sp_pose(&m,i);
            if (!p.visible) continue;
            visible++;
            assert(p.x-60>=0 && p.x+60<=600);
        }
        assert(visible==5);
        assert(sp_pose(&m,m.selected).x==300);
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
    for (int i=0;i<SP_COUNT;i++) {
        press(GM_PLUGIN_BUTTON_RIGHT,GM_PLUGIN_BUTTON_ACTION_TRIGGER); tick_to_rest();
        assert(scene.motion.selected==(i+1)%SP_COUNT);
    }
    press(GM_PLUGIN_BUTTON_LEFT,GM_PLUGIN_BUTTON_ACTION_TRIGGER); tick_to_rest();
    assert(scene.motion.selected==SP_COUNT-1);
    press(GM_PLUGIN_BUTTON_PRIMARY,GM_PLUGIN_BUTTON_ACTION_DOUBLE);
    loop(NULL,40); uint32_t elapsed=scene.motion.elapsed;
    suspend(NULL); loop(NULL,100); assert(scene.motion.elapsed==elapsed);
    resume(NULL); tick_to_rest(); assert(scene.motion.selected==SP_COUNT-1);
    for (int i=0;i<20;i++) press(GM_PLUGIN_BUTTON_PRIMARY,GM_PLUGIN_BUTTON_ACTION_SINGLE);
    assert(scene.motion.queued==5); tick_to_rest(); assert(scene.motion.selected==SP_COUNT-1);
    for (int i=0;i<SP_COUNT;i++) {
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
    host.capabilities|=GM_PLUGIN_CAP_IMU_RAW;
    host.imu_enable=unused_imu_enable; host.imu_read=unused_imu_read;
    assert(start(NULL)==GM_PLUGIN_OK); tick_to_rest();
    gm_plugin_event_t gesture={0}; gesture.type=GM_PLUGIN_EVENT_IMU_GESTURE;
    gesture.data.imu_gesture.gesture=GM_PLUGIN_IMU_GESTURE_RIGHT;
    gesture.data.imu_gesture.active=true;
    assert(!event(NULL,&gesture)); assert(scene.motion.selected==0);
    suspend(NULL); resume(NULL); loop(NULL,40); stop(NULL);
    assert(imu_calls==0); /* No sensor service is used in any lifecycle state. */
    puts("spatial icons: assets, motion, input, lifecycle and failures passed");
    return 0;
}

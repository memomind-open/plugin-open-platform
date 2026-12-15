#ifndef SPATIAL_MOTION_H
#define SPATIAL_MOTION_H
#include <stdint.h>
#include <stdbool.h>

enum { SP_COUNT = 6, SP_END = 1024, SP_SLIDE = 440, SP_HANDOFF = 160 };
typedef struct { int x, y, size, light, angle; bool visible; } sp_pose_t;
typedef struct {
    int selected, direction, queued;
    uint32_t elapsed, duration;
    bool animating;
} sp_motion_t;

static int sp_wrap(int n) { return (n % SP_COUNT + SP_COUNT) % SP_COUNT; }
static int sp_lerp(int a, int b, int t) { return a + (b - a) * t / SP_END; }
static int sp_ease(int t)
{
    int left = SP_END - t;
    return SP_END - (int)((int64_t)left * left * left / (SP_END * SP_END));
}
static int sp_arc_y(int x)
{
    int dx=x-300;
    /* Continue the curve beyond the outer slots for edge entry/exit. */
    return 205-dx*dx/720;
}
static sp_pose_t sp_slot(int slot)
{
    if (!slot) return (sp_pose_t){300,205,120,15,0,true};
    int outer=slot<=-2 || slot>=2;
    int x=300+slot*110;
    return (sp_pose_t){x,sp_arc_y(x),outer ? 56 : 80,outer ? 8 : 11,
                        (slot>0 ? -1 : 1)*(outer ? 40 : 25),slot>=-2 && slot<=2};
}
static sp_pose_t sp_blend(sp_pose_t a, sp_pose_t b, int t)
{
    int x=sp_lerp(a.x,b.x,t);
    return (sp_pose_t){x,sp_arc_y(x),
        sp_lerp(a.size,b.size,t),sp_lerp(a.light,b.light,t),
        sp_lerp(a.angle,b.angle,t),true};
}
static int sp_angle(int t, int direction)
{
    return t >= SP_END ? 0 : direction*t*360/SP_END;
}
static void sp_start(sp_motion_t *m, int direction)
{
    m->direction = direction;
    m->elapsed = 0;
    m->duration = direction ? 1000U : 720U;
    m->animating = true;
}
static void sp_shift(sp_motion_t *m, int direction)
{
    if (m->animating && m->direction) {
        m->queued += direction;
        if (m->queued > 5) m->queued = 5;
        if (m->queued < -5) m->queued = -5;
    } else sp_start(m, direction);
}
static void sp_tick(sp_motion_t *m, uint32_t ms)
{
    if (!m->animating) return;
    if (ms > 100) ms = 100; /* Do not fast-forward after a stall/resume. */
    m->elapsed += ms;
    if (m->elapsed < m->duration) return;
    m->selected = sp_wrap(m->selected + m->direction);
    m->animating = false;
    m->direction = 0;
    if (m->queued) {
        int step = m->queued > 0 ? 1 : -1;
        m->queued -= step;
        sp_start(m, step);
    }
}
static int sp_progress(const sp_motion_t *m)
{
    return !m->animating ? SP_END : (int)(m->elapsed*SP_END/m->duration);
}
static sp_pose_t sp_pose(const sp_motion_t *m, int icon)
{
    int distance=sp_wrap(icon-m->selected);
    int slot=distance>=4 ? distance-SP_COUNT : distance;
    if (distance==3 && m->direction<0) slot=-3;
    sp_pose_t pose=sp_slot(slot);
    if (!m->animating) return pose;
    int p = sp_progress(m), d = m->direction;
    if (!d) {
        if (icon==m->selected) pose.angle=sp_angle(p,1);
        return pose;
    }
    int travel = sp_ease(p < SP_SLIDE ? p*SP_END/SP_SLIDE : SP_END);
    int target=slot-d;
    if (slot>=-2 && slot<=2 && target>=-2 && target<=2) {
        pose=sp_blend(sp_slot(slot),sp_slot(target),travel);
        if (target==0 && p>SP_SLIDE)
            pose.angle=sp_angle((p-SP_SLIDE)*SP_END/(SP_END-SP_SLIDE),d);
        return pose;
    }
    pose.visible=false;
    int outgoing=d>0 ? -2 : 2, incoming=d>0 ? 3 : -3;
    if (slot==outgoing && p<SP_HANDOFF)
        return sp_blend(sp_slot(slot),sp_slot(target),sp_ease(p*SP_END/SP_HANDOFF));
    if (slot==incoming && p>=SP_HANDOFF)
        return sp_blend(sp_slot(slot),sp_slot(target),sp_ease(p>=SP_SLIDE ? SP_END :
                         (p-SP_HANDOFF)*SP_END/(SP_SLIDE-SP_HANDOFF)));
    return pose;
}
#endif

#ifndef SPATIAL_3D_H
#define SPATIAL_3D_H

/* Real-time perspective ray/box intersection. Geometry uses Q4, trig Q10.
 * Only a texture is stored: no rotation frames, float runtime or depth buffer.
 * Yaw preserves vertical edges, so each column needs only two intersections. */
static int sp_sin(int degrees)
{
    static const int16_t quarter[19]={0,89,178,265,350,433,512,587,658,
        724,784,839,887,928,962,989,1008,1020,1024};
    int d=(degrees%360+360)%360, sign=d>=180 ? -1 : 1;
    d%=180;
    if (d>90) d=180-d;
    int i=d/5, fraction=d%5;
    return sign*(quarter[i]+(i<18 ? (quarter[i+1]-quarter[i])*fraction/5 : 0));
}
typedef struct { int u, depth, face; } sp_column_t;
static sp_column_t sp_column(int screen_x, int sine, int cosine)
{
    enum { F=240*16, HALF=48*16, THICK=8*16 };
    sp_column_t hit={0,-100000,0};
    int z=cosine>=0 ? THICK : -THICK;
    int a=(F*cosine-screen_x*sine)/1024;
    int b=(screen_x*cosine+F*sine)/1024;
    int divisor=a;
    if (divisor) {
        int x=(screen_x*F-z*b)/divisor;
        if (x>=-HALF && x<HALF) {
            hit.u=x; hit.depth=(-sine*x+cosine*z)/1024;
            hit.face=cosine>=0 ? 1 : 2;
        }
    }
    int x=sine>=0 ? -HALF : HALF;
    divisor=b;
    if (divisor) {
        z=(screen_x*F-x*a)/divisor;
        if (z>=-THICK && z<=THICK) {
            int depth=(-sine*x+cosine*z)/1024;
            if (depth>hit.depth) {
                hit.u=0; hit.depth=depth; hit.face=3;
            }
        }
    }
    return hit;
}
static void sp_render_3d(uint8_t *output, int size, int angle, const uint8_t *texture)
{
    int stride=(size+1)/2;
    for (int i=0;i<stride*size;i++) output[i]=0;
    int sine=sp_sin(angle), cosine=sp_sin(angle+90);
    int brightness=8+7*(cosine<0 ? -cosine : cosine)/1024;
    for (int x=0;x<size;x++) {
        int screen_x=(2*x+1-size)*60*16/size;
        sp_column_t hit=sp_column(screen_x,sine,cosine);
        if (!hit.face) continue;
        int tx=(hit.u+48*16)/16;
        if (tx<0 || tx>=96) continue;
        for (int y=0;y<size;y++) {
            int screen_y=(2*y+1-size)*60*16/size;
            int local_y=screen_y*(240*16-hit.depth)/(240*16);
            if (local_y < -48*16 || local_y >= 48*16) continue;
            int shade=5;
            if (hit.face!=3) {
                int ty=(local_y+48*16)/16;
                uint8_t packed=texture[ty*48+tx/2];
                int value=(tx&1) ? packed&15 : packed>>4;
                shade=value ? value : 2; /* Opaque backing, not an alpha billboard. */
                shade=shade*brightness/15;
                if (hit.face==2) shade=shade*2/3; /* Dark textured rear face. */
                if (shade<1) shade=1;
            }
            uint8_t *pixel=&output[y*stride+x/2];
            if (x&1) *pixel=(uint8_t)((*pixel&0xf0)|shade);
            else *pixel=(uint8_t)((*pixel&0x0f)|(shade<<4));
        }
    }
}
#endif

#ifndef SPATIAL_3D_H
#define SPATIAL_3D_H

/* Perspective textured faces plus extruded opaque-mask boundary quads.
 * Geometry is Q4, trig Q10. No rectangular backing or stored animation frames. */
enum { SP_EXTRUDE_HALF=3*16, SP_DEPTH_SIZE=144 };
static uint8_t sp_depth[SP_DEPTH_SIZE*SP_DEPTH_SIZE];
static unsigned sp_geometry_icon;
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
    enum { F=240*16, HALF=48*16 };
    sp_column_t hit={0,-100000,0};
    int z=cosine>=0 ? SP_EXTRUDE_HALF : -SP_EXTRUDE_HALF;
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
    return hit;
}
static inline __attribute__((always_inline)) int sp_texel(const uint8_t *texture, int x, int y)
{
    uint8_t packed=texture[y*48+x/2];
    return (x&1) ? packed&15 : packed>>4;
}
static inline __attribute__((always_inline)) int sp_sample(const uint8_t *texture, int u, int v)
{
    /* Q4 coordinates relative to texel centers; clamp the four taps. */
    u-=8; v-=8;
    if (u<0) u=0;
    if (v<0) v=0;
    if (u>95*16) u=95*16;
    if (v>95*16) v=95*16;
    int x=u/16, y=v/16, fx=u%16, fy=v%16;
    int nx=x<95 ? x+1 : x, ny=y<95 ? y+1 : y;
    int top=sp_texel(texture,x,y)*(16-fx)+sp_texel(texture,nx,y)*fx;
    int bottom=sp_texel(texture,x,ny)*(16-fx)+sp_texel(texture,nx,ny)*fx;
    return (top*(16-fy)+bottom*fy+128)/256;
}
typedef struct { int x,y,z; } sp_vertex_t;
static sp_vertex_t sp_project(int x,int y,int z,int sine,int cosine,int size)
{
    int rx=(cosine*x+sine*z)/1024, rz=(-sine*x+cosine*z)/1024;
    /* Keep Q4 screen coordinates until coverage testing, not whole pixels. */
    return (sp_vertex_t){size*8+rx*240*size*16/((240*16-rz)*120),
        size*8+y*240*size*16/((240*16-rz)*120),128+rz/16};
}
static int sp_cross(sp_vertex_t a,sp_vertex_t b,int x,int y)
{ return (b.x-a.x)*(y-a.y)-(b.y-a.y)*(x-a.x); }
static void sp_quad(uint8_t *output,int size,sp_vertex_t a,sp_vertex_t b,sp_vertex_t c,sp_vertex_t d,int shade)
{
    int area=sp_cross(a,b,c.x,c.y);
    if (!area) return;
    if (area<0) { sp_vertex_t swap=b; b=d; d=swap; area=sp_cross(a,b,c.x,c.y); }
    if (area<=0) return;
    int left=a.x<b.x ? a.x:b.x, right=a.x>b.x ? a.x:b.x;
    int top=a.y<b.y ? a.y:b.y, bottom=a.y>b.y ? a.y:b.y;
    if (c.x<left) left=c.x;
    if (c.x>right) right=c.x;
    if (c.y<top) top=c.y;
    if (c.y>bottom) bottom=c.y;
    if (d.x<left) left=d.x;
    if (d.x>right) right=d.x;
    if (d.y<top) top=d.y;
    if (d.y>bottom) bottom=d.y;
    left/=16; right/=16; top/=16; bottom/=16;
    if (left<0) left=0;
    if (top<0) top=0;
    if (right>=size) right=size-1;
    if (bottom>=size) bottom=size-1;
    int stride=(size+1)/2;
    for (int y=top;y<=bottom;y++) for (int x=left;x<=right;x++) {
        int coverage=0;
        for (int sy=4;sy<=12;sy+=8) for (int sx=4;sx<=12;sx+=8) {
            int px=x*16+sx, py=y*16+sy;
            if (sp_cross(a,b,px,py)>=0 && sp_cross(b,c,px,py)>=0 &&
                sp_cross(c,d,px,py)>=0 && sp_cross(d,a,px,py)>=0) coverage++;
        }
        if (!coverage) continue;
        int wa=sp_cross(b,c,x*16+8,y*16+8), wb=sp_cross(c,a,x*16+8,y*16+8), wc=area-wa-wb;
        int depth=(wa*a.z+wb*b.z+wc*c.z)/area;
        if (depth<=sp_depth[y*size+x]) continue;
        sp_depth[y*size+x]=(uint8_t)depth;
        uint8_t *pixel=&output[y*stride+x/2];
        int previous=(x&1) ? *pixel&15 : *pixel>>4;
        int blended=(shade*coverage+previous*(4-coverage)+2)/4;
        if (x&1) *pixel=(uint8_t)((*pixel&0xf0)|blended);
        else *pixel=(uint8_t)((*pixel&0x0f)|(blended<<4));
    }
}
static void sp_wall(uint8_t *output,int size,int x1,int y1,int x2,int y2,int sine,int cosine,int shade)
{
    sp_vertex_t a=sp_project(x1,y1,-SP_EXTRUDE_HALF,sine,cosine,size);
    sp_vertex_t b=sp_project(x2,y2,-SP_EXTRUDE_HALF,sine,cosine,size);
    sp_vertex_t c=sp_project(x2,y2,SP_EXTRUDE_HALF,sine,cosine,size);
    sp_vertex_t d=sp_project(x1,y1,SP_EXTRUDE_HALF,sine,cosine,size);
    sp_quad(output,size,a,b,c,d,shade);
}
static inline __attribute__((always_inline)) int sp_solid(const uint8_t *texture,int x,int y)
{ return x>=0 && x<96 && y>=0 && y<96 && sp_texel(texture,x,y)>=2; }
static void sp_render_3d(uint8_t *output, int size, int angle, const uint8_t *texture)
{
    if (size<1 || size>SP_DEPTH_SIZE) return;
    int stride=(size+1)/2;
    for (int i=0;i<stride*size;i++) output[i]=0;
    if (size==1) return; /* Invisible startup placeholder, no geometry work. */
    for (int i=0;i<size*size;i++) sp_depth[i]=0;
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
            /* Zero remains palette index zero (transparent), not a backing. */
            int shade=sp_sample(texture,hit.u+48*16,local_y+48*16);
            shade=shade*brightness/15;
            if (hit.face==2) shade=shade/2;
            /* Fade the last projected pixel at the silhouette instead of
             * drawing a full-bright staircase. No supersampled framebuffer. */
            int edge=48*16-(local_y<0 ? -local_y : local_y);
            int horizontal=48*16-(hit.u<0 ? -hit.u : hit.u);
            if (horizontal<edge) edge=horizontal;
            int footprint=120*16/size;
            if (edge<footprint) shade=shade*edge/footprint;
            if (shade) sp_depth[y*size+x]=(uint8_t)(128+hit.depth/16);
            uint8_t *pixel=&output[y*stride+x/2];
            if (x&1) *pixel=(uint8_t)((*pixel&0xf0)|shade);
            else *pixel=(uint8_t)((*pixel&0x0f)|(shade<<4));
        }
    }
    /* Only mask boundaries become side walls, including holes in the icon.
     * The depth buffer keeps rear contour edges behind the textured face. */
    for (unsigned i=spatial_edge_offsets[sp_geometry_icon];i<spatial_edge_offsets[sp_geometry_icon+1];i++) {
        const uint8_t *e=spatial_edges[i];
        int mx=(e[0]+e[2])/2-(e[4]==4), my=(e[1]+e[3])/2-(e[4]==3);
        if (!sp_solid(texture,mx,my)) continue;
        sp_wall(output,size,(e[0]-48)*16,(e[1]-48)*16,
            (e[2]-48)*16,(e[3]-48)*16,sine,cosine,e[4]);
    }
}
#endif

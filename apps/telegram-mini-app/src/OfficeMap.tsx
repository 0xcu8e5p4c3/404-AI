import {useEffect,useRef,useState} from 'react'
import type {Scene,GameObjects} from 'phaser'
import type {Employee} from './api'

type Point={x:number;y:number}
const point=(x:number,y:number):Point=>({x,y})
const iso=({x,y}:Point,z=0)=>point(460+(x-y)*34,148+(x+y)*18-z)
const desks=[
  {slug:'arka',x:3,y:2,color:0x58c4a7,skin:0xe7ae8d,hair:0x252032},
  {slug:'sasa',x:6,y:2,color:0xdb7d7e,skin:0xd89a75,hair:0x532d35},
  {slug:'fajar',x:9,y:2,color:0x779fea,skin:0xe7b17e,hair:0x302637},
  {slug:'dinda',x:3,y:6,color:0xa38beb,skin:0xc38768,hair:0x2c2530},
  {slug:'rani',x:6,y:6,color:0xeab261,skin:0xf0ba95,hair:0x3e283f},
  {slug:'naya',x:9,y:6,color:0x6bc3e3,skin:0xc98f71,hair:0x392a37},
  {slug:'gilang',x:3,y:10,color:0xef925c,skin:0xe5a17c,hair:0x36252d},
  {slug:'bima',x:6,y:10,color:0x75a4bb,skin:0xb47757,hair:0x252934},
]
const statusColor:Record<string,number>={idle:0x77d8b4,working:0x6ecbff,thinking:0xd8a7ff,
  waiting_approval:0xffbf73,rendering:0x67e0e7,offline:0x718399}
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)

function polygon(g:GameObjects.Graphics,points:Point[],color:number,alpha=1){
  g.fillStyle(color,alpha).fillPoints(points,true)
}
function block(scene:Scene,x:number,y:number,w:number,d:number,h:number,top:number,left:number,right:number){
  const corners=[point(x,y),point(x+w,y),point(x+w,y+d),point(x,y+d)]
  const base=corners.map(p=>iso(p))
  const roof=corners.map(p=>iso(p,h))
  const g=scene.add.graphics()
  polygon(g,[base[3],base[2],roof[2],roof[3]],left)
  polygon(g,[base[1],base[2],roof[2],roof[1]],right)
  polygon(g,roof,top)
  g.setDepth(x+y+w+d)
  return g
}
function drawOffice(scene:Scene){
  const g=scene.add.graphics().setDepth(-10)
  const floor=[point(0,0),point(12,0),point(12,12),point(0,12)]
  const surface=floor.map(p=>iso(p))
  polygon(g,[surface[3],surface[2],iso(floor[2],-17),iso(floor[3],-17)],0x17273a)
  polygon(g,[surface[2],surface[1],iso(floor[1],-17),iso(floor[2],-17)],0x101e2e)
  polygon(g,surface,0x66504c)
  for(let x=0;x<12;x++)for(let y=0;y<12;y++){
    polygon(g,[point(x,y),point(x+1,y),point(x+1,y+1),point(x,y+1)].map(p=>iso(p)),
      [0x654e49,0x70554e,0x745b51,0x6a514c][(x*7+y*3)%4])
    g.lineStyle(1,0x2b2431,.23).lineBetween(iso(point(x,y+1)).x,iso(point(x,y+1)).y,iso(point(x+1,y+1)).x,iso(point(x+1,y+1)).y)
  }
  for(const edge of [point(12,0),point(0,12)]){
    polygon(g,[iso(point(0,0)),iso(edge),iso(edge,116),iso(point(0,0),116)],0x293c57)
    for(let i=0;i<4;i++){
      const a=(i*2.8+.4)/12,b=(i*2.8+2.8)/12
      const start=point(edge.x*a,edge.y*a),end=point(edge.x*b,edge.y*b)
      polygon(g,[iso(start,18),iso(end,18),iso(end,103),iso(start,103)],0x132438)
      g.lineStyle(2,0x6585a4,.65).strokePoints([iso(start,18),iso(end,18),iso(end,103),iso(start,103)],true)
      for(let j=0;j<9;j++){
        const ratio=(j%3+1)/4
        const p=iso(point(start.x+(end.x-start.x)*ratio,start.y+(end.y-start.y)*ratio),28+(j*17+i*13)%58)
        g.fillStyle(j%3===0?0xffc37e:0x5b89af,.35).fillRect(p.x,p.y,3,5)
      }
    }
  }
  const board=iso(point(10.45,0),67)
  g.fillStyle(0x86dfce,.8).fillCircle(board.x-60,board.y,3)
  scene.add.text(board.x-52,board.y-8,'NEXUS',{fontFamily:'monospace',fontSize:'13px',fontStyle:'bold',color:'#bafbed'}).setDepth(-9)
  for(const {x,y} of desks){
    block(scene,x-.85,y-.55,1.65,1,24,0xc9a187,0x4b3b45,0x624954)
    const monitor=iso(point(x-.25,y-.22),35)
    const base=scene.add.graphics().setDepth(x+y+.6)
    polygon(base,[point(monitor.x-16,monitor.y-15),point(monitor.x+9,monitor.y-4),
      point(monitor.x+9,monitor.y+9),point(monitor.x-16,monitor.y-2)],0x151e31)
    polygon(base,[point(monitor.x-13,monitor.y-12),point(monitor.x+6,monitor.y-4),
      point(monitor.x+6,monitor.y+4),point(monitor.x-13,monitor.y-4)],0x74bac9)
  }
  block(scene,9.5,9.1,1.66,1.22,18,0x966956,0x4c3036,0x69424a)
  const review=iso(point(10.15,9.72),24)
  scene.add.text(review.x,review.y,'REVIEW',{fontFamily:'monospace',fontSize:'10px',color:'#fff3db'}).setOrigin(.5).setDepth(22)
  for(const p of [point(1.05,10.2),point(10.8,3.13),point(2.2,4.88)]){
    const plant=iso(p)
    const art=scene.add.graphics().setDepth(p.x+p.y)
    art.fillStyle(0xc6856d).fillEllipse(plant.x,plant.y-4,15,13)
    art.fillStyle(0x4d9678).fillEllipse(plant.x-5,plant.y-16,12,19)
    art.fillStyle(0x79b294).fillEllipse(plant.x+5,plant.y-20,12,21)
  }
}

type Desk=(typeof desks)[number]
function character(scene:Scene,desk:Desk,choose:()=>void){
  const graphic=scene.add.graphics()
  const label=scene.add.text(0,0,'',{fontFamily:'monospace',fontSize:'10px',fontStyle:'bold',color:'#f1fafc',
    backgroundColor:'#142437',padding:{x:4,y:2}}).setOrigin(.5)
  const target=scene.add.zone(0,0,38,53).setInteractive({useHandCursor:true}).on('pointerdown',choose)
  let current=point(desk.x+1.2,desk.y+.8)
  let state=''
  let path:Point[]=[]
  let identity=''
  let roamAfter=0
  let roamIndex=0
  return (employee:Employee|undefined,time:number,delta:number,reduced:boolean)=>{
    const visible=Boolean(employee)
    graphic.setVisible(visible);label.setVisible(visible);target.setVisible(visible)
    if(!employee){identity='';state='';path=[];return}
    const status=employee.status
    if(status!==state||identity!==employee.id){
      const deskSeat=point(desk.x+.35,desk.y+.86)
      const idle=point(desk.x+1.2,desk.y+.8)
      const waiting=point(desk.x+.48,desk.y+1.54)
      const reviewing=point(9.2+(desks.indexOf(desk)%3)*.76,10.83+(desks.indexOf(desk)%2)*.44)
      const goal=status==='waiting_approval'?reviewing:status==='working'||status==='rendering'?deskSeat
        : status==='thinking'?waiting:idle
      // Use the back of each desk row and the cross-aisle to move between review and work.
      const aisle=point(8.15,desk.y+1.55)
      const sharedRoute=status==='waiting_approval'?[point(current.x,desk.y+1.55),aisle,point(8.15,10.8),goal]
        : state==='waiting_approval'?[point(8.15,10.8),aisle,point(goal.x,desk.y+1.55),goal]:[goal]
      if(!identity||reduced){current=goal;path=[]}
      else path=sharedRoute.filter((p,i)=>distance(p,i?sharedRoute[i-1]:current)>.03)
      identity=employee.id
      state=status
      roamAfter=time+4200+desks.indexOf(desk)*430
    }
    if(reduced&&path.length){current=path.at(-1)!;path=[]}
    if((status==='idle'||status==='offline')&&!reduced&&!path.length&&time>=roamAfter){
      const seat=point(desk.x+1.2,desk.y+.8)
      const lane=point(seat.x,desk.y+1.6)
      const stroll=[lane,point(desk.x+.27,lane.y),point(desk.x+1.75,lane.y),seat]
      const goal=stroll[roamIndex++%stroll.length]
      path=distance(current,goal)>.03?[goal]:[]
      roamAfter=time+3500+(desks.indexOf(desk)%3)*700
    }
    const next=path[0]
    if(next){
      const gap=distance(current,next)
      const step=Math.min(delta,40)*.0037
      if(gap<=step){current=next;path.shift()}
      else current=point(current.x+(next.x-current.x)*step/gap,current.y+(next.y-current.y)*step/gap)
    }
    const walking=path.length>0
    const working=status==='working'||status==='rendering'
    const pose=reduced?0:Math.sin(time/(walking?65:working?95:350))
    const stride=walking?pose*7:0
    const arm=working&&!walking?pose*3:stride*.5
    const p=iso(current)
    const tint=statusColor[status]??statusColor.offline
    const depth=current.x+current.y+.35
    graphic.clear().setPosition(p.x,p.y).setDepth(depth).setAlpha(status==='offline'?.5:1)
    graphic.fillStyle(0x101724,.45).fillEllipse(1,-1,27,9)
    graphic.fillStyle(0x22304c).fillRoundedRect(-7,-17+stride,6,14,2).fillRoundedRect(1,-17-stride,6,14,2)
    graphic.fillStyle(0x151e2e).fillRect(-8,-5+stride,8,4).fillRect(1,-5-stride,8,4)
    graphic.fillStyle(desk.color).fillRoundedRect(-8,-34,16,20,4)
    graphic.fillRoundedRect(-12,-30+arm,5,13,2).fillRoundedRect(7,-30-arm,5,13,2)
    graphic.fillStyle(desk.skin).fillCircle(-9,-16+arm,3).fillCircle(9,-16-arm,3).fillRoundedRect(-8,-49,16,17,5)
    graphic.fillStyle(desk.hair).fillRoundedRect(-9,-51,18,8,4).fillRect(-9,-46,4,6)
    graphic.fillStyle(0x2e2839).fillRect(-3,-41,2,2).fillRect(3,-41,2,2)
    graphic.fillStyle(tint).fillCircle(13,-46,3)
    if(working&&!walking){
      graphic.fillStyle(tint,.55+(pose+1)*.16).fillRect(14,-30,4,2).fillRect(17,-35,4,2)
    }
    if(label.text!==employee.name)label.setText(employee.name)
    label.setPosition(p.x,p.y-61).setDepth(31)
    target.setPosition(p.x,p.y-25).setDepth(30)
  }
}

export default function OfficeMap({employees,onChoose,paused=false}:{employees:Employee[];onChoose:(id:string)=>void;paused?:boolean}){
  const host=useRef<HTMLDivElement>(null)
  const state=useRef(employees)
  const select=useRef(onChoose)
  const freeze=useRef(paused)
  const [failed,setFailed]=useState(false)
  state.current=employees
  select.current=onChoose
  freeze.current=paused
  useEffect(()=>{
    let disposed=false
    let destroy=()=>{}
    void import('phaser').then(({default:Phaser})=>{
      if(disposed||!host.current)return
      const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
      const game=new Phaser.Game({
        type:Phaser.CANVAS,parent:host.current,width:920,height:618,backgroundColor:'#132030',
        scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},
        scene:{
          create(this:Scene){
            drawOffice(this)
            const characters=desks.map(desk=>character(this,desk,()=>{
              const employee=state.current.find(item=>item.slug===desk.slug)
              if(employee)select.current(employee.id)
            }))
            let latest:Employee[]|undefined
            let lookup=new Map<string,Employee>()
            this.events.on('update',(time:number,delta:number)=>{
              if(latest!==state.current){latest=state.current;lookup=new Map(latest.map(item=>[item.slug,item]))}
              characters.forEach((update,index)=>update(lookup.get(desks[index].slug),time,delta,motion.matches||freeze.current))
            })
          },
        },
      })
      destroy=()=>game.destroy(true)
    }).catch(()=>{if(!disposed)setFailed(true)})
    return()=>{disposed=true;destroy()}
  },[])
  return failed?<p role="status">Denah tidak dapat dimuat. Status pekerja tersedia di daftar tim.</p>:
    <div className="office-map" ref={host} aria-hidden="true"/>
}

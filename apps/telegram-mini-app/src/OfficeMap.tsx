import {useEffect,useRef,useState} from 'react'
import type {Scene,GameObjects} from 'phaser'
import type {Employee} from './api'

type Point={x:number;y:number}
const point=(x:number,y:number):Point=>({x,y})
const iso=({x,y}:Point,z=0)=>point(460+(x-y)*34,148+(x+y)*18-z)
const desks=[
  {slug:'muse',x:2.3,y:2.2,color:0xd4d4d4,skin:0xe7ae8d,hair:0x252032},
  {slug:'arya',x:4.8,y:2.2,color:0xb8b8b8,skin:0xd89a75,hair:0x532d35},
  {slug:'danu',x:7.3,y:2.2,color:0x9e9e9e,skin:0xe7b17e,hair:0x302637},
  {slug:'baskara',x:9.8,y:2.2,color:0x858585,skin:0xc38768,hair:0x2c2530},
  {slug:'rangga',x:2.3,y:5.8,color:0xd4d4d4,skin:0xf0ba95,hair:0x3e283f},
  {slug:'kael',x:4.8,y:5.8,color:0xb8b8b8,skin:0xc98f71,hair:0x392a37},
  {slug:'nara',x:7.3,y:5.8,color:0x9e9e9e,skin:0xe5a17c,hair:0x36252d},
  {slug:'bayu',x:9.8,y:5.8,color:0x858585,skin:0xb47757,hair:0x252934},
  {slug:'tantra',x:2.3,y:9.4,color:0xe5e5e5,skin:0xd89a75,hair:0x1f1f1f},
  {slug:'gading',x:4.8,y:9.4,color:0xa3a3a3,skin:0xe7ae8d,hair:0x2e2e2e},
  {slug:'darma',x:7.3,y:9.4,color:0xcccccc,skin:0xc98f71,hair:0x252032},
  {slug:'surya',x:9.8,y:9.4,color:0x737373,skin:0xe5a17c,hair:0x302637},
]
const statusColor:Record<string,number>={idle:0x77d8b4,working:0x6ecbff,thinking:0xd8a7ff,
  waiting_approval:0xffbf73,rendering:0x67e0e7,offline:0x718399}
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)

function polygon(g:GameObjects.Graphics,points:Point[],color:number,alpha=1){
  g.fillStyle(color,alpha).fillPoints(points,true)
}
function block(scene:Scene,x:number,y:number,w:number,d:number,h:number,top:number,left:number,right:number,bottom=0){
  const corners=[point(x,y),point(x+w,y),point(x+w,y+d),point(x,y+d)]
  const base=corners.map(p=>iso(p,bottom))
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
  for(let ring=16;ring>0;ring--){
    g.fillStyle(0x040a12,.026).fillEllipse(460,415,770+ring*13,280+ring*10)
  }
  polygon(g,[surface[3],surface[2],iso(floor[2],-17),iso(floor[3],-17)],0x17273a)
  polygon(g,[surface[2],surface[1],iso(floor[1],-17),iso(floor[2],-17)],0x101e2e)
  polygon(g,surface,0x66504c)
  for(let x=0;x<12;x++)for(let y=0;y<12;y++){
    polygon(g,[point(x,y),point(x+1,y),point(x+1,y+1),point(x,y+1)].map(p=>iso(p)),
      [0x654e49,0x70554e,0x745b51,0x6a514c][(x*7+y*3)%4])
    g.lineStyle(1,0x251c25,.32).strokePoints([
      iso(point(x,y+1)),iso(point(x+1,y+1)),iso(point(x+1,y)),
    ])
    for(let grain=1;grain<=3;grain++){
      const offset=y+grain*.24
      g.lineStyle(1,grain%2?0xdeb091:0x2e2026,.12)
        .strokePoints([iso(point(x+.12,offset)),iso(point(x+.83-(x*3+y)%4*.08,offset))])
    }
  }
  for(const edge of [point(12,0),point(0,12)]){
    polygon(g,[iso(point(0,0)),iso(edge),iso(edge,116),iso(point(0,0),116)],0x293c57)
    for(let i=0;i<4;i++){
      const a=(i*2.8+.4)/12,b=(i*2.8+2.8)/12
      const start=point(edge.x*a,edge.y*a),end=point(edge.x*b,edge.y*b)
      polygon(g,[iso(start,18),iso(end,18),iso(end,103),iso(start,103)],0x132438)
      g.lineStyle(2,0x6585a4,.65).strokePoints([iso(start,18),iso(end,18),iso(end,103),iso(start,103)],true)
      polygon(g,[iso(start,18),iso(end,18),iso(end,22),iso(start,22)],0x70869e)
      polygon(g,[iso(start,86),iso(end,99),iso(end,101),iso(start,92)],0x638ca8,.13)
      for(let j=0;j<14;j++){
        const ratio=(j%3+1)/4
        const p=iso(point(start.x+(end.x-start.x)*ratio,start.y+(end.y-start.y)*ratio),28+(j*17+i*13)%58)
        g.fillStyle(j%3===0?0xffc37e:0x5b89af,.35).fillRect(p.x,p.y,3,5)
      }
    }
  }
  function lamp(start:Point,end:Point){
    const height=92
    const strip=[iso(start,height),iso(end,height),iso(end,height-7),iso(start,height-7)]
    g.lineStyle(2,0x0e1726).strokePoints([iso(start,119),strip[0]]).strokePoints([iso(end,119),strip[1]])
    polygon(g,[strip[3],strip[2],iso(end,20),iso(start,20)],0xe6a365,.09)
    polygon(g,strip,0x372a31)
    const inner=strip.slice(2)
    g.lineStyle(4,0xf5c18a).strokePoints(inner)
    g.lineStyle(1,0xffe5bd).strokePoints(inner)
  }
  lamp(point(.2,2),point(.2,5.9))
  lamp(point(5.8,.2),point(9.4,.2))
  const board=iso(point(10.45,0),67)
  g.fillStyle(0x86dfce,.8).fillCircle(board.x-60,board.y,3)
  scene.add.text(board.x-52,board.y-8,'MAJELIS AI',{fontFamily:'monospace',fontSize:'13px',fontStyle:'bold',color:'#ffffff'}).setDepth(-9)
  for(const {x,y} of desks){
    block(scene,x-.74,y-.47,.13,.13,22,0x78656a,0x473c46,0x554654)
    block(scene,x-.74,y+.26,.13,.13,22,0x78656a,0x473c46,0x554654)
    block(scene,x+.53,y+.21,.2,.14,22,0x78656a,0x473c46,0x554654)
    const chair=iso(point(x+.28,y+.83))
    scene.add.ellipse(chair.x,chair.y,20,7,0x30292e,.6).setDepth(x+y+.9)
    block(scene,x-.85,y-.55,1.65,1,24,0xc9a187,0x6e4a42,0x8c6053,20)
    const monitor=iso(point(x-.25,y-.22),35)
    const base=scene.add.graphics().setDepth(x+y+1.26)
    polygon(base,[point(monitor.x-16,monitor.y-15),point(monitor.x+9,monitor.y-4),
      point(monitor.x+9,monitor.y+9),point(monitor.x-16,monitor.y-2)],0x151e31)
    base.fillStyle(0x2d3443).fillRect(monitor.x-2,monitor.y+8,4,7).fillEllipse(monitor.x,monitor.y+15,14,3)
    const keys=iso(point(x+.16,y+.23),25)
    polygon(base,[point(keys.x-9,keys.y-1),point(keys.x+3,keys.y-6),point(keys.x+12,keys.y-2),
      point(keys.x,keys.y+4)],0x3c4050)
    polygon(base,[point(monitor.x-13,monitor.y-12),point(monitor.x+6,monitor.y-4),
      point(monitor.x+6,monitor.y+4),point(monitor.x-13,monitor.y-4)],0x578eaa)
    base.lineStyle(1,0xa2e5e6,.6).lineBetween(monitor.x-10,monitor.y-6,monitor.x+2,monitor.y-1)
    base.lineStyle(1,0xa2e5e6,.35).lineBetween(monitor.x-10,monitor.y-3,monitor.x-2,monitor.y+1)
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
    art.fillStyle(0x90c39c).fillEllipse(plant.x+2,plant.y-23,8,14)
    art.lineStyle(1,0x39323b,.6).lineBetween(plant.x,plant.y-5,plant.x+2,plant.y-20)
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
  let facing=1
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
      roamAfter=time+260+desks.indexOf(desk)*320
    }
    if(reduced&&path.length){current=path.at(-1)!;path=[]}
    if((status==='idle'||status==='offline')&&!reduced&&!path.length&&time>=roamAfter){
      const seat=point(desk.x+1.2,desk.y+.8)
      const lane=point(seat.x,desk.y+1.6)
      const stroll=[lane,point(desk.x-.4,lane.y),point(desk.x+1.86,lane.y),seat]
      const goal=stroll[roamIndex++%stroll.length]
      path=distance(current,goal)>.03?[goal]:[]
      roamAfter=time+1950+(desks.indexOf(desk)%3)*420
    }
    const next=path[0]
    if(next){
      const gap=distance(current,next)
      const step=Math.min(delta,40)*.0029
      const screenDx=(next.x-next.y)-(current.x-current.y)
      if(Math.abs(screenDx)>.015)facing=Math.sign(screenDx)
      if(gap<=step){current=next;path.shift()}
      else current=point(current.x+(next.x-current.x)*step/gap,current.y+(next.y-current.y)*step/gap)
    }
    const walking=path.length>0
    const working=status==='working'||status==='rendering'
    const pose=reduced?0:Math.sin(time/(walking?65:working?95:350))
    const stride=walking?pose*6*facing:0
    const leftLift=walking?Math.max(0,pose)*4:0
    const rightLift=walking?Math.max(0,-pose)*4:0
    const bounce=walking?Math.abs(pose)*2:0
    const arm=working&&!walking?pose*3:stride*.48
    const p=iso(current)
    const tint=statusColor[status]??statusColor.offline
    const depth=current.x+current.y+.35
    graphic.clear().setPosition(p.x,p.y).setDepth(depth).setAlpha(status==='offline'?.75:1)
    graphic.fillStyle(0x101724,.45).fillEllipse(1,-1,27,9)
    graphic.fillStyle(0x1b273c).fillRoundedRect(-7+stride,-17-leftLift,6,14,2).fillRoundedRect(1-stride,-17-rightLift,6,14,2)
    graphic.fillStyle(0x101824).fillRoundedRect(-8+stride,-5-leftLift,9,4,1).fillRoundedRect(1-stride,-5-rightLift,9,4,1)
    graphic.fillStyle(desk.color,.76).fillRoundedRect(-12-arm,-30-bounce,6,14,2)
    graphic.fillStyle(desk.color).fillRoundedRect(-9,-35-bounce,18,21,5)
    graphic.fillStyle(0xffffff,.14).fillRoundedRect(-7,-33-bounce,9,3,1)
    graphic.fillStyle(desk.color).fillRoundedRect(7+arm,-30-bounce,5,14,2)
    graphic.fillStyle(desk.skin).fillCircle(-9-arm,-16-bounce,3).fillCircle(9+arm,-16-bounce,3)
      .fillRoundedRect(-8,-50-bounce,16,17,6)
    graphic.fillStyle(desk.hair).fillRoundedRect(-9,-52-bounce,18,9,4)
      .fillRect(facing>0?-9:5,-47-bounce,4,8)
    graphic.fillStyle(0x352837).fillRect(-3+facing,-42-bounce,2,2).fillRect(3+facing,-42-bounce,2,2)
    graphic.fillStyle(tint).fillCircle(13,-46,3)
    if(working&&!walking){
      graphic.fillStyle(tint,.55+(pose+1)*.16).fillRect(14,-30,4,2).fillRect(17,-35,4,2)
    }
    if(label.text!==employee.name)label.setText(employee.name)
    label.setPosition(p.x,p.y-61).setDepth(31)
    target.setPosition(p.x,p.y-25).setDepth(30)
  }
}

export default function OfficeMap({employees,onChoose,motion}:{employees:Employee[];onChoose:(id:string)=>void;motion:boolean}){
  const host=useRef<HTMLDivElement>(null)
  const state=useRef(employees)
  const select=useRef(onChoose)
  const animate=useRef(motion)
  const [failed,setFailed]=useState(false)
  state.current=employees
  select.current=onChoose
  animate.current=motion
  useEffect(()=>{
    let disposed=false
    let destroy=()=>{}
    void import('phaser').then(({default:Phaser})=>{
      if(disposed||!host.current)return
      const game=new Phaser.Game({
        type:Phaser.CANVAS,parent:host.current,width:920,height:618,backgroundColor:'#101a28',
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
              characters.forEach((update,index)=>update(lookup.get(desks[index].slug),time,delta,!animate.current))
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

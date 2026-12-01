import {useEffect,useRef} from 'react'
import type {Employee} from './api'
import type {Scene} from 'phaser'
const rooms=[
  ['arka','HQ Manager'],['sasa','Ruang Perencanaan'],['fajar','Ruang Naskah'],
  ['dinda','Studio Animasi'],['rani','Studio Audio'],['naya','Ruang QC'],
  ['gilang','Ruang Publikasi'],['bima','Arsip'],['meeting','Ruang Rapat'],
]
const palette:Record<string,number>={idle:0x62d6aa,working:0x60adfb,thinking:0xd9acfa,waiting_approval:0xf7b75f,offline:0x637084}
const initials:Record<string,string>={arka:'AR',sasa:'SA',fajar:'FA',dinda:'DI',rani:'RA',naya:'NA',gilang:'GI',bima:'BI'}
export default function OfficeMap({employees,onChoose}:{employees:Employee[];onChoose:(id:string)=>void}){
  const host=useRef<HTMLDivElement>(null)
  const state=useRef(employees)
  const select=useRef(onChoose)
  state.current=employees
  select.current=onChoose
  useEffect(()=>{
    let disposed=false
    let destroy=()=>{}
    void import('phaser').then(({default:Phaser})=>{
      if(disposed||!host.current)return
      const game=new Phaser.Game({type:Phaser.CANVAS,parent:host.current,width:900,height:564,
        backgroundColor:'#131d2b',scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},
        scene:{
          create(this:Scene){
            const shell=this.add.graphics()
            for(let i=0;i<9;i++){
              const [slug,label]=rooms[i]
              const x=24+(i%3)*286,y=24+Math.floor(i/3)*174
              shell.fillStyle(0x1c2a3b).fillRoundedRect(x,y,278,164,12)
              shell.lineStyle(1,0x39495c).strokeRoundedRect(x,y,278,164,12)
              shell.fillStyle(0x24354b).fillRoundedRect(x+16,y+51,90,78,9)
              shell.fillStyle(0x334963).fillRoundedRect(x+27,y+64,68,24,4)
              this.add.text(x+16,y+14,label,{fontFamily:'sans-serif',fontSize:'17px',fontStyle:'bold',color:'#edf3ff'})
              if(slug==='meeting')continue
              const icon=this.add.circle(x+158,y+83,30,palette.offline)
              this.add.text(x+158,y+83,initials[slug],{fontSize:'17px',fontFamily:'sans-serif',fontStyle:'bold',color:'#142231'}).setOrigin(.5)
              const status=this.add.text(x+117,y+125,'',{fontSize:'13px',fontFamily:'sans-serif',color:'#bed0e3'})
              this.add.zone(x+139,y+82,278,164).setInteractive({useHandCursor:true}).on('pointerdown',()=>{
                const employee=state.current.find(e=>e.slug===slug)
                if(employee)select.current(employee.id)
              })
              this.events.on('update',()=>{
                const employee=state.current.find(e=>e.slug===slug)
                icon.setFillStyle(palette[employee?.status??'offline']??palette.offline)
                status.setText(employee?employee.name+' · '+employee.status.replaceAll('_',' '):'')
              })
            }
          },
        }})
      destroy=()=>game.destroy(true)
    })
    return()=>{disposed=true;destroy()}
  },[])
  return <div className="office-map" ref={host} aria-hidden="true"/>
}

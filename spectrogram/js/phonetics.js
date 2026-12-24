(function () {
  'use strict';
  var analyser = null, panel, values = {f0:0,f1:0,f2:0,f3:0}, lastUpdate = 0;
  var timeData, freqData, sampleRate = 44100;
  var vowelRefs = [
    {ipa:'/iː/',name:'sheep',f1:300,f2:2500},
    {ipa:'/ɪ/',name:'ship',f1:430,f2:2100},
    {ipa:'/e/',name:'dress',f1:530,f2:1900},
    {ipa:'/æ/',name:'trap',f1:700,f2:1750},
    {ipa:'/ɑː/',name:'father',f1:750,f2:1100},
    {ipa:'/ɒ/',name:'lot',f1:650,f2:950},
    {ipa:'/ɔː/',name:'thought',f1:500,f2:900},
    {ipa:'/ʊ/',name:'foot',f1:470,f2:1200},
    {ipa:'/uː/',name:'goose',f1:330,f2:900},
    {ipa:'/ʌ/',name:'strut',f1:600,f2:1300},
    {ipa:'/ɜː/',name:'nurse',f1:500,f2:1400}
  ];
  function el(tag, cls, text) {
    var node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!==undefined) node.textContent=text;
    return node;
  }
  function metric(parent,label,id,unit) {
    var box=el('div','ph-metric'), cap=el('span','',label), val=el('strong','', '-- '+unit);
    val.id=id; box.appendChild(cap);box.appendChild(val);parent.appendChild(box);
  }
  function build() {
    if(document.getElementById('phoneticsPanel')) return;
    panel=el('section','');panel.id='phoneticsPanel';
    var head=el('div','ph-head'), title=el('div','ph-title','Interpretación fonética'), status=el('div','ph-status','EN ESPERA');
    status.id='phStatus';head.appendChild(title);head.appendChild(status);panel.appendChild(head);
    var grid=el('div','ph-grid');
    metric(grid,'Frecuencia fundamental · F0','phF0','Hz');
    metric(grid,'Primer formante · F1','phF1','Hz');
    metric(grid,'Segundo formante · F2','phF2','Hz');
    metric(grid,'Tercer formante · F3','phF3','Hz');
    panel.appendChild(grid);
    var vowel=el('div','ph-vowel');vowel.appendChild(el('span','','Vocal inglesa acústicamente más cercana'));
    var v=el('strong','','Esperando voz…');v.id='phVowel';vowel.appendChild(v);panel.appendChild(vowel);
    var chartWrap=el('div','ph-chart-wrap');chartWrap.appendChild(el('div','ph-chart-title','Espacio vocálico aproximado · F2 horizontal / F1 vertical'));
    var chart=document.createElement('canvas');chart.id='phVowelChart';chart.width=320;chart.height=190;chartWrap.appendChild(chart);panel.appendChild(chartWrap);
    panel.appendChild(el('div','ph-foot','Estimaciones acústicas orientativas. Los formantes se extraen mediante picos espectrales; no equivalen a una medición clínica LPC ni determinan por sí solos si la pronunciación es correcta.'));
    document.body.appendChild(panel);
    var toggle=el('button','','Fonética');toggle.id='phoneticsToggle';toggle.type='button';
    toggle.addEventListener('click',function(){panel.classList.toggle('ph-hidden');});
    document.body.appendChild(toggle);
    drawChart(0,0);
  }
  function smooth(key,value) {
    if(!value || !isFinite(value)) return values[key];
    values[key]=values[key] ? values[key]*.72+value*.28 : value;
    return values[key];
  }
  function estimatePitch(data,rate) {
    var size=data.length, minLag=Math.floor(rate/350), maxLag=Math.min(Math.floor(rate/70),size-2);
    var rms=0,i,lag,bestLag=-1,best=-1, corr;
    for(i=0;i<size;i++) rms+=data[i]*data[i];
    rms=Math.sqrt(rms/size);
    if(rms<.012) return 0;
    for(lag=minLag;lag<=maxLag;lag++) {
      corr=0;
      for(i=0;i<size-lag;i++) corr+=data[i]*data[i+lag];
      corr/=size-lag;
      if(corr>best){best=corr;bestLag=lag;}
    }
    if(bestLag<0 || best<.00002) return 0;
    return rate/bestLag;
  }
  function spectralPeaks(data,rate) {
    var peaks=[], n=data.length, hzPerBin=rate/(2*n), minBin=2, i, lo, hi, bestBin, best;
    var bands=[[200,1000],[700,3000],[1800,4500]];
    for(var b=0;b<bands.length;b++) {
      lo=Math.max(minBin,Math.floor(bands[b][0]/hzPerBin));
      hi=Math.min(n-2,Math.ceil(bands[b][1]/hzPerBin));
      bestBin=-1;best=-Infinity;
      for(i=lo+1;i<=hi;i++) {
        if(data[i]>data[i-1] && data[i]>=data[i+1] && data[i]>best) {
          var separated=true;
          for(var p=0;p<peaks.length;p++) if(Math.abs(i-peaks[p].bin)*hzPerBin<240) separated=false;
          if(separated){best=data[i];bestBin=i;}
        }
      }
      peaks.push(bestBin>0?{bin:bestBin,hz:Math.round(bestBin*hzPerBin),db:best}:null);
    }
    return peaks;
  }
  function classify(f1,f2) {
    if(!f1||!f2) return null;
    var best=null,score=Infinity;
    for(var i=0;i<vowelRefs.length;i++) {
      var v=vowelRefs[i], d=Math.pow((f1-v.f1)/260,2)+Math.pow((f2-v.f2)/650,2);
      if(d<score){score=d;best=v;}
    }
    return score<4.8?best:null;
  }
  function drawChart(f1,f2) {
    var c=document.getElementById('phVowelChart');if(!c)return;
    var ctx=c.getContext('2d'),w=c.width,h=c.height;
    ctx.clearRect(0,0,w,h);ctx.strokeStyle='rgba(255,255,255,.15)';ctx.lineWidth=1;
    for(var x=35;x<w-12;x+=68){ctx.beginPath();ctx.moveTo(x,12);ctx.lineTo(x,h-24);ctx.stroke();}
    for(var y=18;y<h-20;y+=38){ctx.beginPath();ctx.moveTo(28,y);ctx.lineTo(w-10,y);ctx.stroke();}
    ctx.fillStyle='#aeb8c7';ctx.font='10px Roboto';ctx.fillText('F2 →',w-42,h-7);ctx.fillText('F1 ↓',4,12);
    var refs=[[300,2500],[430,2100],[530,1900],[700,1750],[750,1100],[650,950],[500,900],[470,1200],[330,900],[600,1300],[500,1400]];
    ctx.font='10px Roboto';
    for(var i=0;i<refs.length;i++){
      var px=30+(refs[i][1]-700)/2100*(w-48), py=18+(refs[i][0]-250)/550*(h-48);
      ctx.fillStyle='rgba(180,190,205,.6)';ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2);ctx.fill();
    }
    if(f1&&f2){
      var mx=30+(f2-700)/2100*(w-48),my=18+(f1-250)/550*(h-48);
      ctx.strokeStyle='#ffd27a';ctx.lineWidth=2;ctx.beginPath();ctx.arc(mx,my,7,0,Math.PI*2);ctx.stroke();
      ctx.fillStyle='#ffd27a';ctx.beginPath();ctx.arc(mx,my,3,0,Math.PI*2);ctx.fill();
    }
  }
  function setText(id,text){var node=document.getElementById(id);if(node)node.textContent=text;}
  function update(node) {
    if(!node || !panel) return;
    var now=performance.now();if(now-lastUpdate<90)return;lastUpdate=now;
    if(!timeData || timeData.length!==node.fftSize){timeData=new Float32Array(node.fftSize);freqData=new Float32Array(node.frequencyBinCount);}
    node.getFloatTimeDomainData(timeData);node.getFloatFrequencyData(freqData);
    sampleRate=node.context.sampleRate||44100;
    var rms=0;for(var i=0;i<timeData.length;i++)rms+=timeData[i]*timeData[i];rms=Math.sqrt(rms/timeData.length);
    var pitch=estimatePitch(timeData,sampleRate), peaks=spectralPeaks(freqData,sampleRate);
    var f1=peaks[0]&&peaks[0].db>-75?peaks[0].hz:0;
    var f2=peaks[1]&&peaks[1].db>-75?peaks[1].hz:0;
    var f3=peaks[2]&&peaks[2].db>-75?peaks[2].hz:0;
    var voiced=pitch>0 && rms>.012;
    setText('phStatus',rms>.012?(voiced?'VOZ SONORA':'SONIDO ACTIVO'):'EN ESPERA');
    setText('phF0',voiced?Math.round(smooth('f0',pitch))+' Hz':'—');
    setText('phF1',voiced&&f1?Math.round(smooth('f1',f1))+' Hz':'—');
    setText('phF2',voiced&&f2?Math.round(smooth('f2',f2))+' Hz':'—');
    setText('phF3',voiced&&f3?Math.round(smooth('f3',f3))+' Hz':'—');
    var candidate=voiced?classify(values.f1||f1,values.f2||f2):null;
    setText('phVowel',candidate?candidate.ipa+' · '+candidate.name:'No hay una vocal estable identificable');
    drawChart(voiced?values.f1:0,voiced?values.f2:0);
  }
  function init() {
    build();
    window.schoolPhoneticsUpdate=update;
    if(window.schoolPhoneticsAnalyser) update(window.schoolPhoneticsAnalyser);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
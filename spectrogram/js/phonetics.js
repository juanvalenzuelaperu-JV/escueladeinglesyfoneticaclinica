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
    {ipa:'/ɜː/',name:'nurse',f1:500,f2:1400},
    {ipa:'/ə/',name:'about',f1:500,f2:1500}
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
    var vowel=el('div','ph-vowel');vowel.appendChild(el('span','','Fonema inglés acústicamente más cercano'));
    var v=el('strong','','Esperando voz…');v.id='phVowel';vowel.appendChild(v);panel.appendChild(vowel);
    var chartWrap=el('div','ph-chart-wrap');chartWrap.appendChild(el('div','ph-chart-title','Espacio vocálico aproximado · F2 horizontal / F1 vertical'));
    var chart=document.createElement('canvas');chart.id='phVowelChart';chart.width=320;chart.height=190;chartWrap.appendChild(chart);panel.appendChild(chartWrap);
    var inventory=el('div','ph-library');
    inventory.appendChild(el('div','ph-section-label ph-inventory-heading','BIBLIOTECA IPA · INGLÉS BRITÁNICO'));
    inventory.appendChild(el('div','ph-inventory-note','Inventario de referencia con ejemplos léxicos. Selección visual de fonemas; sin controles adicionales.'));
    function addGroup(label,items){
      inventory.appendChild(el('div','ph-section-label',label));
      var list=el('div','ph-inventory');
      items.forEach(function(item){
        var tile=el('div','ph-phone');
        tile.appendChild(el('span','ph-phone-ipa',item.ipa));
        tile.appendChild(el('span','ph-phone-word',item.name));
        tile.setAttribute('title',item.ipa+' · '+item.name);
        list.appendChild(tile);
      });
      inventory.appendChild(list);
    }
    addGroup('VOCALES · 12',vowelRefs);
    addGroup('DIPTONGOS · 8',diphthongRefs);
    addGroup('OCLUSIVAS · 6',consonantRefs.filter(function(x){return x.kind==='plosive';}));
    addGroup('FRICATIVAS · 9',consonantRefs.filter(function(x){return x.kind==='fricative';}));
    addGroup('AFRICADAS · 2',consonantRefs.filter(function(x){return x.kind==='affricate';}));
    addGroup('NASales · 3',consonantRefs.filter(function(x){return x.kind==='nasal';}));
    addGroup('APROXIMANTES Y LATERAL · 4',consonantRefs.filter(function(x){return x.kind==='approximant'||x.kind==='lateral';}));
    panel.appendChild(inventory);
    panel.appendChild(el('div','ph-foot','Estimaciones acústicas orientativas. La clasificación de consonantes y diptongos es experimental; no equivale a una evaluación clínica validada.'));
    document.body.appendChild(panel);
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

  // Inventario complementario SSBE: referencias descriptivas y reglas acústicas ligeras.
  // Las consonantes se estiman por rasgos; no son umbrales clínicos ni pares mínimos entrenados.
  var diphthongRefs = [
    {ipa:'/eɪ/',name:'day',start:[530,1900],end:[300,2500]},
    {ipa:'/aɪ/',name:'my',start:[750,1200],end:[300,2400]},
    {ipa:'/ɔɪ/',name:'boy',start:[500,900],end:[300,2200]},
    {ipa:'/əʊ/',name:'go',start:[500,1500],end:[330,900]},
    {ipa:'/aʊ/',name:'now',start:[750,1200],end:[350,900]},
    {ipa:'/ɪə/',name:'near',start:[430,2100],end:[500,1400]},
    {ipa:'/eə/',name:'hair',start:[530,1900],end:[500,1400]},
    {ipa:'/ʊə/',name:'tour',start:[470,1200],end:[500,1400]}
  ];
  var consonantRefs = [
    {ipa:'/p/',name:'pen',kind:'plosive',voice:false,place:'bilabial'},
    {ipa:'/b/',name:'book',kind:'plosive',voice:true,place:'bilabial'},
    {ipa:'/t/',name:'tea',kind:'plosive',voice:false,place:'alveolar'},
    {ipa:'/d/',name:'day',kind:'plosive',voice:true,place:'alveolar'},
    {ipa:'/k/',name:'key',kind:'plosive',voice:false,place:'velar'},
    {ipa:'/ɡ/',name:'go',kind:'plosive',voice:true,place:'velar'},
    {ipa:'/f/',name:'fine',kind:'fricative',voice:false,place:'labiodental'},
    {ipa:'/v/',name:'voice',kind:'fricative',voice:true,place:'labiodental'},
    {ipa:'/θ/',name:'think',kind:'fricative',voice:false,place:'dental'},
    {ipa:'/ð/',name:'this',kind:'fricative',voice:true,place:'dental'},
    {ipa:'/s/',name:'see',kind:'fricative',voice:false,place:'alveolar'},
    {ipa:'/z/',name:'zoo',kind:'fricative',voice:true,place:'alveolar'},
    {ipa:'/ʃ/',name:'ship',kind:'fricative',voice:false,place:'postalveolar'},
    {ipa:'/ʒ/',name:'measure',kind:'fricative',voice:true,place:'postalveolar'},
    {ipa:'/h/',name:'house',kind:'fricative',voice:false,place:'glottal'},
    {ipa:'/tʃ/',name:'chair',kind:'affricate',voice:false,place:'postalveolar'},
    {ipa:'/dʒ/',name:'judge',kind:'affricate',voice:true,place:'postalveolar'},
    {ipa:'/m/',name:'man',kind:'nasal',voice:true,place:'bilabial'},
    {ipa:'/n/',name:'no',kind:'nasal',voice:true,place:'alveolar'},
    {ipa:'/ŋ/',name:'sing',kind:'nasal',voice:true,place:'velar'},
    {ipa:'/ɹ/',name:'red',kind:'approximant',voice:true,place:'postalveolar'},
    {ipa:'/j/',name:'yes',kind:'approximant',voice:true,place:'palatal'},
    {ipa:'/w/',name:'we',kind:'approximant',voice:true,place:'labial-velar'},
    {ipa:'/l/',name:'leg',kind:'lateral',voice:true,place:'alveolar'}
  ];
  var formantTrail = [], energyTrail = [];
  function acousticFeatures(time, spectrum, rate) {
    var n=time.length, rms=0, crossings=0, i, prev=time[0]||0;
    for(i=0;i<n;i++){rms+=time[i]*time[i];if(i&&((time[i]>=0&&prev<0)||(time[i]<0&&prev>=0)))crossings++;prev=time[i];}
    rms=Math.sqrt(rms/n);
    var zcr=crossings/n, hz=rate/(2*spectrum.length), total=0, weighted=0;
    var low=0,mid=0,high=0, veryHigh=0;
    for(i=1;i<spectrum.length;i++){
      var db=spectrum[i]; if(!isFinite(db)||db<-110)continue;
      var power=Math.pow(10,db/10), freq=i*hz;
      total+=power;weighted+=power*freq;
      if(freq<1000)low+=power;else if(freq<2500)mid+=power;else if(freq<5000)high+=power;else veryHigh+=power;
    }
    return {rms:rms,zcr:zcr,centroid:total?weighted/total:0,
      low:total?low/total:0,mid:total?mid/total:0,high:total?high/total:0,
      veryHigh:total?veryHigh/total:0};
  }
  function rememberFormants(f1,f2,features) {
    formantTrail.push({f1:f1||0,f2:f2||0,rms:features.rms,centroid:features.centroid});
    if(formantTrail.length>18)formantTrail.shift();
    energyTrail.push(features.rms);if(energyTrail.length>8)energyTrail.shift();
  }
  function classifyDiphthong() {
    if(formantTrail.length<4)return null;
    var a=formantTrail[0],b=formantTrail[formantTrail.length-1];
    if(!a.f1||!a.f2||!b.f1||!b.f2)return null;
    var movement=Math.abs(b.f1-a.f1)+Math.abs(b.f2-a.f2);
    if(movement<260)return null;
    var best=null,score=Infinity;
    for(var i=0;i<diphthongRefs.length;i++){
      var d=diphthongRefs[i];
      var e=Math.pow((a.f1-d.start[0])/360,2)+Math.pow((a.f2-d.start[1])/850,2)+
        Math.pow((b.f1-d.end[0])/360,2)+Math.pow((b.f2-d.end[1])/850,2);
      if(e<score){score=e;best=d;}
    }
    return score<12?best:null;
  }
  function classifyConsonant(x, voiced, burst) {
    if(x.rms<.008)return null;
    var c=null;
    if(!voiced && x.centroid<1700 && x.rms<.035)return consonantRefs[14]; // /h/\n    if(x.centroid>1700 && x.zcr>.055){
      if(burst && x.centroid>2600)return consonantRefs[15+(voiced?1:0)];
      if(x.centroid>3900)return voiced?consonantRefs[11]:consonantRefs[10]; // /z/ or /s/
      if(x.centroid>2600)return voiced?consonantRefs[13]:consonantRefs[12]; // /ʒ/ or /ʃ/
      if(x.centroid>1800)return voiced?consonantRefs[7]:consonantRefs[6]; // /v/ or /f/
      return voiced?consonantRefs[9]:consonantRefs[8]; // /ð/ or /θ/
    }
    if(burst){var place=x.centroid<900?0:(x.centroid<1900?1:2);return voiced?consonantRefs[[1,3,5][place]]:consonantRefs[[0,2,4][place]];}
    if(voiced && x.low>.55 && x.centroid<1800){
      if(x.centroid<650)return consonantRefs[17]; // /m/
      if(x.centroid<1050)return consonantRefs[18]; // /n/
      return consonantRefs[19]; // /ŋ/
    }
    if(voiced && x.centroid<2400){
      if(x.centroid<850)return consonantRefs[22]; // /w/
      if(x.centroid>1850)return consonantRefs[21]; // /j/
      if(x.mid>.35 && x.high<.25)return consonantRefs[20]; // /ɹ/
      return consonantRefs[23]; // /l/
    }
    if(!voiced && x.rms<.035 && x.centroid<2600)return consonantRefs[14]; // /h/
    return c;
  }
  function classifyAll(f1,f2,features,voiced,burst) {
    var dip=voiced?classifyDiphthong():null;
    if(dip)return {ipa:dip.ipa,name:dip.name,kind:'diphthong'};
    var vowel=voiced?classify(f1,f2):null;
    if(vowel)return {ipa:vowel.ipa,name:vowel.name,kind:'vowel'};
    var consonant=classifyConsonant(features,voiced,burst);
    return consonant?{ipa:consonant.ipa,name:consonant.name,kind:consonant.kind}:null;
  }
  function drawChart(f1,f2) {
    var c=document.getElementById('phVowelChart');if(!c)return;
    var ctx=c.getContext('2d'),w=c.width,h=c.height;
    ctx.clearRect(0,0,w,h);ctx.strokeStyle='rgba(255,255,255,.15)';ctx.lineWidth=1;
    for(var x=35;x<w-12;x+=68){ctx.beginPath();ctx.moveTo(x,12);ctx.lineTo(x,h-24);ctx.stroke();}
    for(var y=18;y<h-20;y+=38){ctx.beginPath();ctx.moveTo(28,y);ctx.lineTo(w-10,y);ctx.stroke();}
    ctx.fillStyle='#aeb8c7';ctx.font='10px Roboto';ctx.fillText('F2 →',w-42,h-7);ctx.fillText('F1 ↓',4,12);
    var refs=[[300,2500],[430,2100],[530,1900],[700,1750],[750,1100],[650,950],[500,900],[470,1200],[330,900],[600,1300],[500,1400],[500,1500]];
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
    var features=acousticFeatures(timeData,freqData,sampleRate);\n    var previousEnergy=energyTrail.length?energyTrail[energyTrail.length-1]:features.rms;\n    var burst=energyTrail.length>=2 && features.rms>previousEnergy*1.75 && features.rms>.018;\n    rememberFormants(f1,f2,features);
    setText('phStatus',rms>.012?(voiced?'VOZ SONORA':'SONIDO ACTIVO'):'EN ESPERA');
    setText('phF0',voiced?Math.round(smooth('f0',pitch))+' Hz':'—');
    setText('phF1',voiced&&f1?Math.round(smooth('f1',f1))+' Hz':'—');
    setText('phF2',voiced&&f2?Math.round(smooth('f2',f2))+' Hz':'—');
    setText('phF3',voiced&&f3?Math.round(smooth('f3',f3))+' Hz':'—');
    var candidate=classifyAll(values.f1||f1,values.f2||f2,features,voiced,burst);
    setText('phVowel',candidate?candidate.ipa+' · '+candidate.name:'Escuchando rasgos del fonema…');
    drawChart(voiced?values.f1:0,voiced?values.f2:0);
  }
  function init() {
    build();
    window.schoolPhoneticsUpdate=update;
    if(window.schoolPhoneticsAnalyser) update(window.schoolPhoneticsAnalyser);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
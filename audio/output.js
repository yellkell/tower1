import { Engine } from './engine.js';
class RefineryOutput extends AudioWorkletProcessor {
  constructor(options){
    super();
    this.mix=new Engine(options.processorOptions,sampleRate);
    this.port.onmessage=e=>this.mix.receive(e.data);
  }
  process(inputs,outputs){
    const out=outputs[0],music=inputs[0];
    this.mix.render(out[0],out[1],music[0],music[1]);
    return true;
  }
}
registerProcessor('tower-audio',RefineryOutput);

import { Controller, Get, Inject } from '@nestjs/common';
import { Require } from '../../auth/auth.guard';
import { SystemService } from './system.service';

@Controller('api/system')
export class SystemController {
  constructor(@Inject(SystemService) private readonly system: SystemService) {}

  /**
   * CPU/RAM của máy và của tiến trình, GPU (nvidia-smi), Ollama, voice bridge, Gemini, nhà cung cấp
   * thực tế và thời gian từng khâu của lượt gần nhất. Probe có cache ~5 giây, không chạy suy luận.
   */
  @Get('metrics')
  @Require('authenticated')
  metrics() {
    return this.system.metrics();
  }
}

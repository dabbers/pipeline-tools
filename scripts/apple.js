import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

if (process.platform !== 'darwin') throw Error('Build Apple Vision on macOS');
mkdirSync('apps/bin',{recursive:true});
execFileSync('xcrun',['swiftc','-parse-as-library','-O','ios/App/App/VisionTools.swift','ios/App/App/AppleImage.swift',
  'native-ios/PipelineTools/Models/PipelineError.swift', 'native-ios/PipelineTools/Tools/LanguageTools.swift',
  'native-ios/PipelineTools/Tools/SpeechTools.swift', 'apps/AppleCommand.swift',
  '-o','apps/bin/pipeline-vision'],{stdio:'inherit'});
execFileSync('xcrun',['swiftc','-parse-as-library','-O','apps/ClipboardHistory.swift',
  '-o','apps/bin/pipeline-clipboard'],{stdio:'inherit'});
execFileSync('xcrun',['swiftc','-parse-as-library','-O','apps/ScrollSession.swift',
  '-o','apps/bin/pipeline-scroll'],{stdio:'inherit'});

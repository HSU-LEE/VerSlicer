// Words of the page that the desktop does not have: key -> [Korean, English], used through t() of i18n.js. Role J.
import { addTexts } from '../i18n.js';

addTexts({
  // What a browser cannot do (limits.js, PLAN 6)
  pgPrinterTitle: ['브라우저에서는 프린터에 연결할 수 없습니다', "Your browser can't reach the printer"],
  pgPrinterWhy: ['웹 페이지는 집 안 네트워크의 프린터와 통신할 수 없습니다. 상태 보기, 카메라, 바로 출력은 Mac용 VerSlicer에서만 됩니다. 이 작업은 다음 방법으로 출력할 수 있습니다.', "A web page isn't allowed to talk to printers on your home network, so status, camera and direct printing work only in the VerSlicer app for Mac. You can still print this job:"],
  pgPrinterStep1: ['슬라이스한 파일을 저장하세요.', 'Save the sliced file.'],
  pgPrinterStep2: ['Bambu Connect를 열고 파일을 끌어다 놓거나, 파일을 프린터의 메모리 카드에 복사하세요.', "Open Bambu Connect and drop the file on it, or copy the file to the printer's memory card."],
  pgMacApp: ['Mac 앱 받기', 'Get the Mac app'],
  pgHostTitle: ['프린터의 웹 페이지', "The printer's web page"],
  pgHostWhy: ['이 프린터는 자체 웹 페이지로 조작합니다. 브라우저 안에서는 VerSlicer가 그 페이지를 보여 줄 수 없습니다.', "This printer is controlled through its own web page. VerSlicer can't show that page inside a browser tab."],
  pgHostStep: ['G-code 파일을 저장한 뒤 프린터 페이지에서 올리세요.', "Save the G-code file and upload it on the printer's page."],
  pgHostOpen: ['프린터 페이지 열기', 'Open printer page'],
  pgSignTitle: ['Bambu Lab 로그인', 'Signing in to Bambu Lab'],
  pgSignWhy: ['Bambu Lab 로그인은 Mac용 VerSlicer에서만 됩니다. 슬라이스와 내보내기는 계정 없이 여기서 할 수 있습니다.', 'Signing in to Bambu Lab works only in the VerSlicer app for Mac. Slicing and exporting work here without an account.'],
  pgSyncTitle: ['프린터에 연결되어 있지 않습니다', 'No printer is connected'],
  pgSyncWhy: ['웹 페이지는 집 안 네트워크의 프린터와 통신할 수 없어서 프린터와 AMS의 정보를 읽거나 프린터를 조작할 수 없습니다. 프린터, 노즐, 필라멘트는 왼쪽에서 직접 고르세요. 동기화는 Mac용 VerSlicer에서 됩니다.', "A web page isn't allowed to talk to printers on your home network, so it can't read what is in the printer and its AMS, or control it. Choose the printer, nozzle and filaments yourself on the left. Syncing works in the VerSlicer app for Mac."],
  pgFolderTitle: ['설정 폴더', 'Configuration folder'],
  pgFolderWhy: ['웹 페이지는 폴더를 열 수 없습니다. 사전 설정과 환경 설정을 파일 하나로 저장할 수 있습니다.', "A web page can't open folders. You can save your presets and settings as one file."],
  pgFolderSave: ['파일로 저장', 'Save as a file'],
  pgNetTitle: ['네트워크 테스트', 'Network test'],
  pgNetWhy: ['웹 페이지는 이름 확인이나 핑 같은 네트워크 검사를 할 수 없습니다. 이 페이지는 처음 열 때만 인터넷이 필요하고, 그다음부터는 인터넷 없이도 슬라이스합니다.', "A web page can't run network checks such as looking up names or pinging. This page needs the internet only the first time you open it; after that it slices without a connection."],
  pgKeysTitle: ['브라우저가 쓰는 단축키', 'Keys the browser keeps'],
  pgKeysWhy: ['브라우저 탭에서는 {k} 키를 브라우저가 먼저 씁니다. 메뉴를 쓰거나, VerSlicer를 앱으로 설치하면 이 키도 작동합니다.', 'In a browser tab the browser takes {k} for itself. Use the menus, or install VerSlicer as an app, where these keys work too.'],
  pgScriptTitle: ['후처리 스크립트', 'Post-processing scripts'],
  pgScriptWhy: ['스크립트는 Mac용 VerSlicer에서만 실행됩니다. 입력한 내용은 사전 설정에 저장됩니다.', 'Scripts run only in the VerSlicer app for Mac. They are saved with the preset.'],
  pgReloadTitle: ['디스크에서 다시 불러오기', 'Reload from disk'],
  pgReloadWhy: ['웹 페이지는 디스크의 파일을 스스로 다시 읽을 수 없습니다. 바뀐 파일을 골라 다시 가져오세요.', "A web page can't read a file from your disk again by itself. Choose the changed file to import it again."],
  pgReloadPick: ['파일 고르기', 'Choose a file'],
  pgFormatTitle: ['열 수 없는 형식', "This format can't be opened"],
  pgFormatWhy: ['USD와 ABC 파일은 macOS가 변환해 주어야 해서 Mac용 VerSlicer에서만 열립니다. STL, 3MF, OBJ, STEP으로 저장해서 가져오세요.', 'USD and ABC files are converted by macOS, so only the VerSlicer app for Mac opens them. Save the model as STL, 3MF, OBJ or STEP and import that.'],
  pgPrefTitle: ['브라우저에서는 쓰지 않는 설정', 'Not used in a browser'],
  pgPrefWhy: ['이 설정은 Mac용 VerSlicer에서만 쓰입니다.', 'This preference works only in the VerSlicer app for Mac.'],
  pgPrefLater: ['이 기능은 아직 Mac용 VerSlicer에서만 됩니다.', 'So far this works only in the VerSlicer app for Mac.'],
  pgPrefShared: ['공유 프로필 목록은 프로그램에도 아직 주소가 없습니다.', 'The list of shared profiles has no address yet, in the program as well.'],
  pgPrefCoach: ['프로그램에서도 지금 화면 구성에서는 이 도움말이 나오지 않습니다.', 'The program does not show these hints in its present layout either.'],
  pgPrefStealth: ['이 페이지는 처음부터 아무것도 클라우드로 보내지 않습니다.', 'This page sends nothing to a cloud in the first place.'],
  pgPrefStable: ['사이트에는 안정 버전만 올라옵니다.', 'The site only has stable versions.'],
  pgPrefLog: ['이 페이지는 기록 파일을 쓰지 않습니다.', 'This page writes no log files.'],
  pgPrefPresets: ['기본 제공 사전 설정은 페이지와 함께 항상 최신으로 받습니다.', 'The built-in presets always come up to date with the page.'],
  pgCalTitle: ['프린터에서 하는 보정', 'Calibration on the printer'],
  pgCalWhy: ['이 보정은 연결된 프린터에서 실행됩니다. 교정 메뉴의 테스트는 여기서도 됩니다. 슬라이스해서 출력한 뒤 가장 좋은 값을 입력하세요.', 'This calibration runs on a connected printer. The tests in the Calibration menu work here: slice one, print it, and enter the best value.'],
  pgCalOpen: ['교정 메뉴 열기', 'Open the Calibration menu'],
  pgAiTitle: ['AI 연결', 'Connect an AI'],
  pgAiWhy: ['ChatGPT 로그인은 컴퓨터의 프로그램만 받을 수 있는 주소로 돌아옵니다. 여기서는 API 키로 연결하거나, 키 없이 기본 규칙을 쓰세요.', 'The ChatGPT sign-in returns to an address that only a program on your computer can receive. Connect with an API key here, or use the built-in rules without one.'],
  pgWorldTitle: ['MakerWorld', 'MakerWorld'],
  pgWorldWhy: ['MakerWorld는 다른 웹 페이지가 모델을 찾거나 내려받지 못하게 합니다. 사이트에서 파일을 받은 뒤 이 창에 끌어다 놓으세요.', "MakerWorld doesn't let other web pages search or download models. Download the file on the site, then drop it on this window."],
  pgWorldOpen: ['MakerWorld 열기', 'Open MakerWorld'],
  pgConnectTitle: ['Bambu Connect로 출력', 'Print with Bambu Connect'],
  pgConnectWhy: ['슬라이스한 파일을 저장했습니다. 웹 페이지는 저장한 파일을 다른 프로그램에 넘겨줄 수 없으니 마지막 단계만 직접 해 주세요.', "The sliced file has been saved. A web page can't hand a saved file to another program, so the last step is yours."],
  pgConnectStep1: ['Bambu Connect를 여세요.', 'Open Bambu Connect.'],
  pgConnectStep2: ['내려받은 .gcode.3mf 파일을 그 창에 끌어다 놓으세요.', 'Drop the downloaded .gcode.3mf file on its window.'],
  pgConnectStep3: ['프린터를 고르고 출력을 시작하세요.', 'Choose your printer and start the print.'],
  // Pages
  pgKeysNote: ['{k}: 브라우저 탭에서는 브라우저가 이 키를 씁니다. VerSlicer를 앱으로 설치하면 작동합니다.', '{k}: in a browser tab the browser takes these keys. They work when VerSlicer is installed as an app.'],
  // Home: the words of resources/web/data/text.js
  pgLogin: ['로그인', 'Login'], pgRecent: ['최근', 'Recent'], pgNew: ['새 프로젝트', 'New Project'], pgNewSub: ['새 프로젝트 생성', 'Create new project'],
  pgOpen: ['프로젝트 열기', 'Open Project'], pgRecently: ['최근 사용', 'Recently opened'], pgClear: ['전체 해제', 'Clear all'], pgRemove: ['제거', 'Remove'],
  // The setup wizard, from the same file
  pgWelcome: ['VerSlicer에 오신 것을 환영합니다', 'Welcome to VerSlicer'], pgWelcomeSub: ['VerSlicer는 여러 단계로 설정됩니다. 시작!', "VerSlicer will be setup in several steps. Let's start!"], pgStart: ['시작', 'Get Started'], pgFinish: ['완료', 'Finish'], pgBack: ['뒤로', 'Back'], pgReading: ['로딩 중……', 'Loading……'],
  // Preset Bundle
  pgBundleLocal: ['로컬', 'Local'], pgBundleDelete: ['번들 삭제', 'Delete bundle'], pgBundleAsk: ['이 번들과 그 안의 사전 설정을 모두 삭제하시겠습니까?', 'Delete this bundle and all presets in it?'], pgBundleNone: ['가져온 번들이 없습니다. 파일 ▸ 가져오기 ▸ 설정 가져오기에서 .orca_bundle 파일을 여세요.', 'No bundles have been imported. Open an .orca_bundle file with File ▸ Import ▸ Import Configs.'],
  // Check for Updates
  pgNewVersion: ['사이트에 새 버전이 있습니다. 페이지를 새로 고치면 바로 쓸 수 있고, 하던 작업은 그대로 돌아옵니다.', 'The site has a newer version. Reload the page to use it; your job comes back by itself.'], pgReload: ['새로 고침', 'Reload'],
  // Printers of other brands: resources/web/orca/missing_connection.html
  pgConnection: ['프린터 연결', 'Printer Connection'], pgSetUp: ['장치를 보려면 프린터 연결을 설정하세요.', 'Please set up your printer connection to view the device.'],
});

// Long texts of the Calibration page as they stand in the desktop's source.
export const FLOW_DYNAMICS = 'Please find the details of Flow Dynamics Calibration from our wiki.\n\nUsually the calibration is unnecessary. When you start a single color/material print, with the "flow dynamics calibration" option checked in the print start menu, the printer will follow the old way, calibrate the filament before the print; When you start a multi color/material print, the printer will use the default compensation parameter for the filament during every filament switch which will have a good result in most cases.\n\nPlease note that there are a few cases that can make the calibration results unreliable, such as insufficient adhesion on the build plate. Improving adhesion can be achieved by washing the build plate or applying glue. For more information on this topic, please refer to our Wiki.\n\nThe calibration results have about 10 percent jitter in our test, which may cause the result not exactly the same in each calibration. We are still investigating the root cause to do improvements with new updates.';
export const AUTO_FLOW = 'Auto Flow Rate Calibration utilizes Bambu Lab\'s Micro-Lidar technology, directly measuring the calibration patterns. However, please be advised that the efficacy and accuracy of this method may be compromised with specific types of materials. Particularly, filaments that are transparent or semi-transparent, sparkling-particled, or have a high-reflective finish may not be suitable for this calibration and can produce less-than-desirable results.\n\nThe calibration results may vary between each calibration or filament. We are still improving the accuracy and compatibility of this calibration through firmware updates over time.\n\nCaution: Flow Rate Calibration is an advanced process, to be attempted only by those who fully understand its purpose and implications. Incorrect usage can lead to sub-par prints or printer damage. Please make sure to carefully read and understand the process before doing it.';

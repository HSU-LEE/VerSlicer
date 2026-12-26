// Words of the page that the desktop does not have: key -> [Korean, English], used through t() of i18n.js. Role C.
import { addTexts } from '../i18n.js';

addTexts({
  // The start picture. The first two are the desktop's words; its catalogue is among the things still to be loaded.
  frConfig: ['구성 파일 로드 중...', 'Loading configuration...'], frWindow: ['메인 창 만드는 중...', 'Creating main window...'],
  frFullscreen: ['전체 화면', 'Full screen'], frLeaveFullscreen: ['전체 화면 끝내기', 'Leave full screen'],
  frMenus: ['메뉴', 'Menus'], frPages: ['페이지', 'Pages'],
  frSliceList: ['슬라이스 방법 고르기', 'Choose what to slice'], frPrintList: ['출력 방법 고르기', 'Choose how to print'],
  frSettings: ['설정', 'Settings'], frCloseSettings: ['설정 닫기', 'Close the settings'],
});

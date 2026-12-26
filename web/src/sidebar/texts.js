// Words of the page that the desktop does not have: key -> [Korean, English], used through t() of i18n.js. Role D.
import { addTexts } from '../i18n.js';

addTexts({
  sdChoose: ['프린터를 선택하세요', 'Choose a printer'],
  sdWidth: ['사이드바 너비', 'Width of the sidebar'],
  sdSync: ['웹 브라우저는 집 안 네트워크의 프린터와 통신할 수 없습니다. 동기화는 Mac용 VerSlicer에서만 됩니다.', "A web browser can't talk to printers on your home network. Syncing works only in the VerSlicer app for Mac."],
  sdFilamentNo: ['필라멘트 {n}', 'Filament {n}'],
  sdFull: ['필라멘트는 {n}개까지 쓸 수 있습니다.', 'Up to {n} filaments can be used.'],
  sdCreate: ['여기서는 지금 고른 프린터를 바탕으로 만듭니다. 프린터 설정에서 값을 바꾸고 새 이름으로 저장하면 목록의 사용자 사전 설정에 나옵니다.', 'Here a new printer starts from the one that is selected. Change its values in Printer settings and save it under a new name: it then appears under User presets in the list.'],
  sdNone: ['찾는 이름이 없습니다.', 'Nothing with this name.'],
  // resources/web/data/text.js: the wording of the wizard's pages 23 and 24
  sdPrinters: ['프린터 선택', 'Printer Selection'], sdFilaments: ['필라멘트 선택', 'Filament Selection'], sdVendors: ['공급업체', 'Vendors'], sdVendor: ['공급업체', 'Vendor'], sdType: ['필라멘트 종류', 'Filament type'],
  sdOnePrinter: ['하나 이상의 프린터를 선택해야 합니다.', 'At least one printer must be selected.'], sdOneFilament: ['하나 이상의 필라멘트를 선택해야 합니다.', 'At least one filament must be selected.'],
  sdAccept: ['수락', 'Confirm'], sdAll: ['전체', 'All'], sdClear: ['전체 해제', 'Clear all'],
  sdLarge: ['큰 그림', 'Large pictures'], sdSmall: ['작은 그림', 'Small pictures'], sdList: ['목록', 'List'],
  sdSystem: ['시스템 필라멘트', 'System Filaments'], sdCustom: ['사용자 필라멘트', 'Custom Filaments'], sdNew: ['새로 만들기', 'Create New'], sdDefault: ['기본 필라멘트를 사용하시겠습니까?', 'Do you want to use default filament ?'],
  sdFilter: ['항목 거르기', 'Filter items'], sdOnly: ['선택 여부로 거르기', 'Filter by selection'], sdChecked: ['선택됨', 'Checked'], sdUnchecked: ['선택 안 됨', 'Unchecked'], sdFiltered: ['거른 항목 선택', 'Select filtered'], sdVisible: ['보이는 항목 선택', 'Select visible'], sdNoItems: ['항목 없음', 'No items'],
  sdAllOf: ['{n} 모두 선택', 'Select all of {n}'],
});

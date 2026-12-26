// Words of the page that the desktop does not have: key -> [Korean, English], used through t() of i18n.js. Role K.
import { addTexts } from '../i18n.js';

addTexts({
  // The account row. The desktop signs in to ChatGPT, which a web page cannot (N15): here the visitor's own key does it.
  asConnect: ['Anthropic API 연결', 'Connect Anthropic API'],
  asConnectTip: ['내 API 키로 연결합니다. 연결하지 않아도 자주 쓰는 요청은 알아듣습니다.', 'Connects with your own API key. Common requests work without it.'],
  asConnected: ['Anthropic API 연결됨', 'Anthropic API connected'],
  asSignOutTip: ['이 브라우저에서 API 키를 지웁니다.', 'Removes the API key from this browser.'],
  asSignOutAsk: ['이 브라우저에 저장된 API 키를 지울까요?', 'Remove the API key saved in this browser?'],
  asSignedOut: ['연결을 해제했습니다.', 'Signed out.'],
  asModel: ['AI 모델', 'AI model'],
  asKeyText: ['Anthropic 콘솔에서 만든 API 키를 넣으세요. 키는 이 브라우저에만 저장하고 api.anthropic.com에만 보냅니다. 요금은 키 주인에게 청구됩니다.', 'Enter an API key made in the Anthropic Console. It is kept in this browser and sent only to api.anthropic.com. Usage is billed to the owner of the key.'],
  asKey: ['API 키', 'API key'], asKeyGet: ['API 키 만들기', 'Create an API key'],
  asKeyBad: ['API 키가 맞지 않습니다. 확인하고 다시 넣어 주세요.', 'The API key was not accepted. Check it and enter it again.'],
  asConsent: ['API를 연결하면 도우미가 Anthropic의 AI 모델을 사용합니다. 사용하면 다음 정보가 내 API 키로 Anthropic에 전송됩니다.\n\n• 입력하거나 말한 요청 문장\n• 플레이트 상태: 모델 이름과 크기, 현재 프린터·필라멘트·출력 설정\n\n모델 파일(STL/3MF) 자체와 G-code는 보내지 않습니다. 음성 입력은 브라우저의 음성 인식을 사용하며, 소리가 브라우저 회사의 서버로 갈 수 있습니다. API 키는 이 브라우저에만 저장되며 VerSlicer 서버는 없습니다.\n\n동의하고 AI 도우미를 사용할까요?',
    'Once connected, the assistant uses AI models of Anthropic. When you use it, the following is sent to Anthropic with your API key:\n\n• What you type or say\n• Plate state: model names and sizes; current printer, filament and print settings\n\nModel files (STL/3MF) and G-code are not sent. Voice input uses the speech recognition of your browser, which may send the sound to its maker. The API key is stored only in this browser; there is no VerSlicer server.\n\nAgree and use the AI assistant?'],
  asWelcome: ['도우미가 출력에 대한 질문에 답하고 설정을 대신 바꿔 드립니다. 자주 쓰는 요청은 바로 알아듣습니다. 그 밖의 말도 이해하게 하려면 위의 Anthropic API 연결을 누르세요.', 'The assistant answers questions about printing and changes settings for you. It understands common requests right away. To have it understand everything else, press Connect Anthropic API above.'],
  // Answers
  asUnknown: ['무슨 뜻인지 모르겠습니다. 아래처럼 말해 보거나, 위에서 API를 연결하세요.', 'I did not understand that. Try something like the examples below, or connect the API above.'],
  asNow: ['지금 값: {v}', 'Current value: {v}'],
  asWould: ['이렇게 바꾸면 됩니다.', 'This is what would change:'],
  asCopied: ['모델을 복제했습니다.', 'Copied the model.'],
  asNoSpots: ['약한 곳을 찾지 못했습니다. 이대로 출력해도 됩니다.', 'I found no weak spots. It can be printed as it is.'],
  asSpots: ['출력하기 전에 볼 곳이 있습니다.', 'Look at this before you print.'],
  asNoAnswer: ['AI가 이 요청에는 답하지 않았습니다.', 'The AI declined this request.'],
  asLimit: ['사용 한도에 닿았습니다. 잠시 후 다시 시도하세요.', 'The usage limit was reached. Try again in a moment.'],
  asTrouble: ['AI 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도하세요.', 'The AI server is having a temporary problem. Try again in a moment.'],
  asOffline: ['AI 서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.', 'Cannot reach the AI server. Check your internet connection.'],
  asMakerWorld: ['브라우저에서는 MakerWorld 모델을 바로 가져올 수 없습니다. 아래 페이지에서 파일을 내려받아 이 창에 끌어다 놓으세요.\n{u}', 'A browser cannot import from MakerWorld directly. Download the file from this page and drop it here.\n{u}'],
  asNoVoice: ['이 브라우저는 음성 입력을 지원하지 않습니다. Chrome, Edge 또는 Safari에서 사용하세요.', 'This browser has no voice input. Use Chrome, Edge or Safari.'],
  asMicBlocked: ['마이크 사용이 차단되어 있습니다. 브라우저의 사이트 설정에서 허용하세요.', 'The microphone is blocked. Allow it in the site settings of your browser.'],
  asNoSound: ['말소리가 들리지 않았습니다.', 'No speech was heard.'],
  asResize: ['도우미 너비 조절', 'Resize the assistant'],
  // What the example questions are answered with, and a few others that no setting's own explanation covers
  asBrim: ['브림은 첫 층 둘레에 얇게 덧대는 테두리입니다. 바닥에 닿는 면적을 넓혀 모델이 떨어지거나 모서리가 뜨는 것을 막습니다. 출력이 끝나면 떼어 냅니다. 키가 크거나 바닥이 좁은 모델에 쓰세요.', 'A brim is a thin rim around the first layer. It gives the model more hold on the plate, so it does not come loose and its corners do not lift. You peel it off after printing. Use it for tall models and for small bases.'],
  asSupport: ['아래가 비어 있는 면이 바닥과 이루는 각도가 {a}°보다 작으면 서포트가 필요합니다. 양쪽이 받쳐진 짧은 다리 모양은 서포트 없이도 출력됩니다. 필요한 곳을 잘 모르겠으면 ‘이거 잘 뽑힐까?’라고 물어보세요.', 'You need supports where a surface hangs over empty space at less than {a}° to the plate. Short bridges held at both ends print without them. If you are not sure, ask “Will this print well?”.'],
  asCorners: ['플라스틱은 식으면서 줄어듭니다. 위층이 줄어들며 아래층을 당기면 모서리부터 바닥에서 들뜹니다. 브림을 두르고, 베드를 깨끗이 닦고, 첫 몇 층은 팬을 약하게 하면 나아집니다. ABS와 ASA는 챔버를 닫고 출력하세요.', 'Plastic shrinks as it cools. The upper layers pull on the lower ones, and the corners come off the plate first. A brim, a clean plate and less fan on the first layers help. Print ABS and ASA with the chamber closed.'],
  asStrings: ['노즐이 빈 곳을 건너갈 때 녹은 플라스틱이 새어 나와 실이 생깁니다. 필라멘트를 말리고, 노즐 온도를 5°C씩 낮추고, 리트랙션을 확인하세요.', 'Strings appear when molten plastic leaks from the nozzle while it crosses open space. Dry the filament, lower the nozzle temperature in steps of 5 °C, and check the retraction.'],
  asFirstLayer: ['첫 층은 깨끗하고 평평한 플레이트에 살짝 눌려야 잘 붙습니다. 플레이트를 주방 세제로 닦고, 플레이트 종류를 맞게 고르고, 첫 층을 천천히 출력하세요. 그래도 떨어지면 브림을 두르세요.', 'The first layer holds when it is pressed lightly onto a clean, level plate. Wash the plate with dish soap, choose the right plate type and print the first layer slowly. If it still comes loose, add a brim.'],
});

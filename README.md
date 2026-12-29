# Lane (레인)

이클립스에 익숙한 사람을 위한 가벼운 Java 웹 개발 도구입니다. Windows용이며 Rust(Tauri 2)와 TypeScript로 만들었습니다.

- 프로젝트 탐색, 편집, 통합 검색, 요청 흐름(Controller → Service → Mapper → JSP)
- Java 분석과 자동 완성, 이름 바꾸기, 디버그, JUnit
- Tomcat 등록, 게시, 실행, 디버그(이클립스의 Servers 뷰와 같은 방식)
- Git, 터미널, DB, HTTP 요청, Maven·Gradle·npm 실행
- Claude, Codex 세션

## 폴더

| 폴더 | 내용 |
|---|---|
| `core/` | 파일, 검색, 흐름, Tomcat 등 창과 관계없는 부분(Rust) |
| `app/` | 창과 설치 파일 설정(Tauri 2) |
| `ui/` | 화면(TypeScript, CodeMirror 6, xterm.js) |
| `javaparts/` | `runtime/lane-parts.jar`, `lane-run.jar`의 소스 |
| `runtime/` | 함께 담는 프로그램이 놓이는 곳 |
| `e2e/` | 실제 창을 움직이는 시험 |

## 빌드

필요한 것: Windows 10/11 x64, Rust(MSVC), Node.js, WebView2.

`runtime/`에는 크기 때문에 다른 곳에서 만든 프로그램을 올리지 않았습니다. 빌드하기 전에 `runtime/LICENSES.txt`에 적힌 버전을 받아 아래 이름으로 넣어야 합니다. 없으면 Java 분석과 디버그가 되지 않습니다.

- `runtime/jre/` JRE 25
- `runtime/jdtls/` Eclipse JDT Language Server
- `runtime/java-debug.jar` Debug Server for Java
- `runtime/lombok.jar` Project Lombok

```bat
cd ui
npm ci
cd ..\app
..\ui\node_modules\.bin\tauri.cmd build
```

설치 파일은 `target\release\bundle\nsis\`에 생깁니다. 코드 서명은 하지 않습니다.

## 시험

```bat
cargo test -p lane-core
cd ui && npm test
```

`e2e/`의 시험과 `javaparts/`의 빌드 스크립트는 이 폴더 옆에 시험용 JDK, Tomcat, Maven 저장소가 있어야 돌아갑니다.

## 알려진 제한

- Tomcat 내려받기, SVN, JSP 중단점은 없습니다.
- 같은 이름의 클래스가 든 프로젝트 둘을 한 Tomcat에서 디버그할 때, 그 클래스에서는 식 계산과 조건 중단점이 되지 않습니다. 실행 중에 더한 중단점은 한쪽에만 걸릴 수 있고, 다시 시작하면 둘 다 걸립니다.

함께 담는 프로그램의 라이선스는 `runtime/LICENSES.txt`에 있습니다.

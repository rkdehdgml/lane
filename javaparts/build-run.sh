#!/bin/bash
# Builds runtime/lane-run.jar: what runs inside the Java of a project. Kept apart from lane-parts.jar, because it goes on the class path of the tests
# and has to be for Java 8. Run in WSL from the folder lane; takes JUnit from the lab only to compile against it.
set -e
J=../tools/jdk-17.0.21.1+2/bin; M=../home/.m2/repository/org/junit/platform; O=javaparts/out-run; rm -rf $O; mkdir -p $O
CP="$(ls runtime/jdtls/plugins/org.junit_4*.jar);$(ls runtime/jdtls/plugins/org.hamcrest_*.jar);$M/junit-platform-launcher/1.9.3/junit-platform-launcher-1.9.3.jar;$M/junit-platform-engine/1.9.3/junit-platform-engine-1.9.3.jar;$M/junit-platform-commons/1.9.3/junit-platform-commons-1.9.3.jar;../home-egov/.m2/repository/org/apiguardian/apiguardian-api/1.1.2/apiguardian-api-1.1.2.jar"
$J/javac.exe --release 8 -Xlint:all,-options -Werror -encoding UTF-8 -cp "$CP" -d $O javaparts/src/lane/junit/*.java
$J/javac.exe --release 17 -Xlint:all -Werror -encoding UTF-8 -d $O javaparts/src/lane/prof/*.java
$J/jar.exe --create --file runtime/lane-run.jar -C $O .
rm -rf $O; ls -la runtime/lane-run.jar

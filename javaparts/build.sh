#!/bin/bash
# Builds runtime/lane-parts.jar with the JDK 17 of the lab. Run in WSL from the folder lane.
set -e
J=../tools/jdk-17.0.21.1+2/bin; rm -rf javaparts/out; mkdir -p javaparts/out
$J/javac.exe --release 17 -Xlint:all -Werror -encoding UTF-8 -d javaparts/out javaparts/src/lane/*.java
$J/jar.exe --create --file runtime/lane-parts.jar -C javaparts/out .
rm -rf javaparts/out; ls -la runtime/lane-parts.jar

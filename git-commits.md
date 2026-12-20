Create a local branch and make changes:
**************************************
git checkout -b live-release-0.1
git add .
git push origin live-release-0.1

In Server:
**********
git fetch origin
git branch -vv  
git checkout live-release-0.1
git pull

More Commands:
*************
git branch -vv  == to see branches
// 07-2 A+B和C —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	int t, i;
	long long a, j, k;   // 原文为 long：PTA/Linux 上 long=8 字节，本机 MinGW=4 字节会溢出，改 long long 两边通用
	scanf("%d", &t);
	if(t >= 1 && t <= 10)
	{
		for(i=1; i<=t; ++i)
		{
			scanf("%lld%lld%lld", &a, &j, &k);
			if(a + j > k)
			{
				printf("Case #%d: true\n", i);
			}
			else
			{
				printf("Case #%d: false\n", i);
			}
		}
	}

	return 0;
}

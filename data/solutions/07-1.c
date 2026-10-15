// 07-1 换个格式输出整数 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	int i, j, B, S;
	scanf("%d", &i);
	if(i >= 1 && i < 1000)
	{
		if(i >= 1 && i < 10)
		{
			for(j=1; j<=i; ++j)
			{
				printf("%d", j);
			}
		}
		if(i >= 10 && i < 100)
		{
			S = i / 10;
			for(j=1; j<=S; ++j)
			{
				printf("S");
			}
			i = i % 10;
			for(j=1; j<=i; ++j)
			{
				printf("%d", j);
			}
		}
		if(i >= 100 && i < 1000)
		{
			B = i / 100;
			for(j=1; j<=B; ++j)
			{
				printf("B");
		    }
			S = i /10 % 10;
			for(j=1; j<=S; ++j)
			{
				printf("S");
			}
			i = i % 10;
			for(j=1; j<=i; ++j)
			{
				printf("%d", j);
		    }
		}
	}

	return 0;
}

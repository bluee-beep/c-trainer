// 08-2 求矩阵的局部极大值 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int a[21][21];

int main()
{
	int m, n, i, j, p = 0;
	scanf("%d %d", &m, &n);
	for ( i=0; i<m; i++ )
	{
		for ( j=0; j<n; j++ )
		{
			scanf("%d", &a[i][j]);
		}
	}
	for ( i=1; i<m-1; i++ )
	{
		for ( j=1; j<n-1; j++ )
		{
			if ( a[i][j] > a[i][j+1] && a[i][j] > a[i][j-1] &&
			    a[i][j] > a[i+1][j] && a[i][j] > a[i-1][j] )
			{
		    	printf("%d %d %d\n", a[i][j], i+1, j+1);
		    	p = 1;
			}
		}
	}
	if ( !p )
	{
		printf("None %d %d\n", m, n);
	}

	return 0;
}

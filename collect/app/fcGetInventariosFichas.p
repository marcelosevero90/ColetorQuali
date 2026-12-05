{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcGetInventariosFichas MCE}
&ENDIF

{include/i-freeac.i}

DEFINE TEMP-TABLE tt-dep-cache NO-UNDO
    FIELD cod-depos AS CHAR
    FIELD nome      AS CHAR
    INDEX idx-pk IS PRIMARY UNIQUE cod-depos.

DEFINE TEMP-TABLE tt-loc-cache NO-UNDO
    FIELD cod-estabel AS CHAR
    FIELD cod-depos   AS CHAR
    FIELD cod-localiz AS CHAR
    FIELD descricao   AS CHAR
    INDEX idx-pk IS PRIMARY UNIQUE cod-estabel cod-depos cod-localiz.

PROCEDURE pi-find:

    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.

    // Criacao do Retorno
    DEFINE VAR oJsonArray   AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput  AS JsonObject NO-UNDO.

    DEFINE VAR c-ep-codigo  AS CHAR       NO-UNDO.
    DEFINE VAR cCodEstab    AS CHAR       NO-UNDO.
    DEFINE VAR dtSaldo      AS DATE       NO-UNDO INITIAL ?.
    DEFINE VAR cDtSaldo     AS CHAR       NO-UNDO.
    DEFINE VAR iAno         AS INT        NO-UNDO.
    DEFINE VAR iMes         AS INT        NO-UNDO.
    DEFINE VAR iDia         AS INT        NO-UNDO.
    DEFINE VAR cItCodigo    AS CHAR       NO-UNDO.
    DEFINE VAR cCodDepos    AS CHAR       NO-UNDO.
    DEFINE VAR cCodLocaliz  AS CHAR       NO-UNDO.
    DEFINE VAR cLote        AS CHAR       NO-UNDO.
    DEFINE VAR cCodRefer    AS CHAR       NO-UNDO.
    DEFINE VAR cUsuario     AS CHAR       NO-UNDO.
    DEFINE VAR iNrContagem  AS INT        NO-UNDO.

    DEFINE VAR cDscSit           AS CHAR NO-UNDO.
    DEFINE VAR l-existe-reg      AS LOG  NO-UNDO.
    DEFINE VAR lApenasPendentes  AS LOG  NO-UNDO.
    DEFINE VAR lPermMesmoUsuario AS LOG  NO-UNDO INITIAL YES.
    DEFINE VAR iNrContagAtiva    AS INT  NO-UNDO INITIAL 1.

    // Paginacao por keyset (nr-ficha) - pageSize = 0 mantem retorno legado completo
    DEFINE VAR iChunk            AS INT  NO-UNDO INITIAL 1.
    DEFINE VAR iPageSize         AS INT  NO-UNDO INITIAL 0.
    DEFINE VAR iLastNrFicha      AS INT  NO-UNDO INITIAL 0.
    DEFINE VAR iNextLastNrFicha  AS INT  NO-UNDO INITIAL 0.
    DEFINE VAR iCount            AS INT  NO-UNDO INITIAL 0.
    DEFINE VAR lHasMore          AS LOG  NO-UNDO INITIAL NO.

    // Faixas indexadas fechadas (evita IF...ELSE TRUE no WHERE)
    DEFINE VAR dDtIni     AS DATE NO-UNDO INITIAL 01/01/1900.
    DEFINE VAR dDtFim     AS DATE NO-UNDO INITIAL 12/31/2999.
    DEFINE VAR cEstabIni  AS CHAR NO-UNDO INITIAL "".
    DEFINE VAR cEstabFim  AS CHAR NO-UNDO INITIAL "ZZZZZZZZZZZZ".
    DEFINE VAR cDeposIni  AS CHAR NO-UNDO INITIAL "".
    DEFINE VAR cDeposFim  AS CHAR NO-UNDO INITIAL "ZZZZZZZZZZZZ".

    DEFINE VAR cNomeDepos   AS CHAR NO-UNDO.
    DEFINE VAR cDescLocaliz AS CHAR NO-UNDO.
    DEFINE VAR dDtValiLote  AS DATE NO-UNDO.

    EMPTY TEMP-TABLE tt-dep-cache.
    EMPTY TEMP-TABLE tt-loc-cache.

    bloco:
    DO ON ERROR UNDO, LEAVE:

        aJsonPayloadArray = NEW JsonArray().
        IF jsonInput:Has("payload") THEN DO:
            aJsonPayloadArray = jsonInput:getJSONArray("payload") NO-ERROR.
            IF NOT VALID-OBJECT(aJsonPayloadArray) OR aJsonPayloadArray:LENGTH = 0 THEN DO:
                aJsonPayloadArray = NEW JsonArray().
                oJsonPayloadObject = CAST(jsonInput:getJSONObject("payload"), "JSONObject") NO-ERROR.
                IF VALID-OBJECT(oJsonPayloadObject) THEN
                    aJsonPayloadArray:ADD(oJsonPayloadObject).
            END.
        END.

        IF jsonInput:Has("codEmpresa") THEN
            ASSIGN c-ep-codigo = jsonInput:GetCharacter("codEmpresa") NO-ERROR.
        IF (c-ep-codigo = "" OR c-ep-codigo = ?) AND jsonInput:Has("epCodigo") THEN
            ASSIGN c-ep-codigo = jsonInput:GetCharacter("epCodigo") NO-ERROR.

        IF jsonInput:Has("apenasPendentes") THEN
            ASSIGN lApenasPendentes = jsonInput:GetLogical("apenasPendentes") NO-ERROR.
        IF jsonInput:Has("pageSize") THEN
            ASSIGN iPageSize = jsonInput:GetInteger("pageSize") NO-ERROR.
        IF jsonInput:Has("chunk") THEN
            ASSIGN iChunk = jsonInput:GetInteger("chunk") NO-ERROR.
        IF jsonInput:Has("lastNrFicha") THEN
            ASSIGN iLastNrFicha = jsonInput:GetInteger("lastNrFicha") NO-ERROR.

        IF VALID-OBJECT(aJsonPayloadArray) AND aJsonPayloadArray:LENGTH > 0 THEN DO:
            DO iContPayload = 1 TO aJsonPayloadArray:LENGTH ON ERROR UNDO, LEAVE:
                oJsonPayloadObject = aJsonPayloadArray:GetJsonObject(iContPayload).

                IF oJsonPayloadObject:Has("codEstabel") THEN
                    ASSIGN cCodEstab = oJsonPayloadObject:GetCharacter("codEstabel") NO-ERROR.
                IF oJsonPayloadObject:Has("itCodigo") THEN
                    ASSIGN cItCodigo = oJsonPayloadObject:GetCharacter("itCodigo") NO-ERROR.
                IF oJsonPayloadObject:Has("codDepos") THEN
                    ASSIGN cCodDepos = oJsonPayloadObject:GetCharacter("codDepos") NO-ERROR.
                IF oJsonPayloadObject:Has("codLocaliz") THEN
                    ASSIGN cCodLocaliz = oJsonPayloadObject:GetCharacter("codLocaliz") NO-ERROR.
                IF oJsonPayloadObject:Has("lote") THEN
                    ASSIGN cLote = oJsonPayloadObject:GetCharacter("lote") NO-ERROR.
                IF oJsonPayloadObject:Has("codRefer") THEN
                    ASSIGN cCodRefer = oJsonPayloadObject:GetCharacter("codRefer") NO-ERROR.
                IF oJsonPayloadObject:Has("nrContagem") THEN
                    ASSIGN iNrContagem = oJsonPayloadObject:GetInteger("nrContagem") NO-ERROR.
                IF oJsonPayloadObject:Has("codUsuario") THEN
                    ASSIGN cUsuario = oJsonPayloadObject:GetCharacter("codUsuario") NO-ERROR.
                IF oJsonPayloadObject:Has("apenasPendentes") THEN
                    ASSIGN lApenasPendentes = oJsonPayloadObject:GetLogical("apenasPendentes") NO-ERROR.
                IF oJsonPayloadObject:Has("pageSize") THEN
                    ASSIGN iPageSize = oJsonPayloadObject:GetInteger("pageSize") NO-ERROR.
                IF oJsonPayloadObject:Has("chunk") THEN
                    ASSIGN iChunk = oJsonPayloadObject:GetInteger("chunk") NO-ERROR.
                IF oJsonPayloadObject:Has("lastNrFicha") THEN
                    ASSIGN iLastNrFicha = oJsonPayloadObject:GetInteger("lastNrFicha") NO-ERROR.

                IF oJsonPayloadObject:Has("dtSaldo") THEN DO:
                    ASSIGN cDtSaldo = TRIM(oJsonPayloadObject:GetCharacter("dtSaldo")) NO-ERROR.
                    IF cDtSaldo = ? THEN ASSIGN cDtSaldo = "".
                    IF LENGTH(cDtSaldo) >= 10 AND SUBSTRING(cDtSaldo, 5, 1) = "-" THEN DO:
                        ASSIGN iAno = INT(SUBSTRING(cDtSaldo, 1, 4))
                               iMes = INT(SUBSTRING(cDtSaldo, 6, 2))
                               iDia = INT(SUBSTRING(cDtSaldo, 9, 2)) NO-ERROR.
                        ASSIGN dtSaldo = DATE(iMes, iDia, iAno) NO-ERROR.
                    END.
                    ELSE IF LENGTH(cDtSaldo) >= 10 AND SUBSTRING(cDtSaldo, 3, 1) = "/" THEN DO:
                        ASSIGN iDia = INT(SUBSTRING(cDtSaldo, 1, 2))
                               iMes = INT(SUBSTRING(cDtSaldo, 4, 2))
                               iAno = INT(SUBSTRING(cDtSaldo, 7, 4)) NO-ERROR.
                        ASSIGN dtSaldo = DATE(iMes, iDia, iAno) NO-ERROR.
                    END.
                    ELSE DO:
                        ASSIGN dtSaldo = oJsonPayloadObject:GetDate("dtSaldo") NO-ERROR.
                    END.
                END.

                IF c-ep-codigo = "" OR c-ep-codigo = ? THEN DO:
                    IF oJsonPayloadObject:Has("codEmpresa") THEN
                        ASSIGN c-ep-codigo = oJsonPayloadObject:GetCharacter("codEmpresa") NO-ERROR.
                    IF (c-ep-codigo = "" OR c-ep-codigo = ?) AND oJsonPayloadObject:Has("epCodigo") THEN
                        ASSIGN c-ep-codigo = oJsonPayloadObject:GetCharacter("epCodigo") NO-ERROR.
                END.
            END.
        END.
        ELSE DO:
            IF jsonInput:Has("codEstabel") THEN
                ASSIGN cCodEstab = jsonInput:GetCharacter("codEstabel") NO-ERROR.
            IF jsonInput:Has("itCodigo") THEN
                ASSIGN cItCodigo = jsonInput:GetCharacter("itCodigo") NO-ERROR.
            IF jsonInput:Has("codDepos") THEN
                ASSIGN cCodDepos = jsonInput:GetCharacter("codDepos") NO-ERROR.
            IF jsonInput:Has("codLocaliz") THEN
                ASSIGN cCodLocaliz = jsonInput:GetCharacter("codLocaliz") NO-ERROR.
            IF jsonInput:Has("lote") THEN
                ASSIGN cLote = jsonInput:GetCharacter("lote") NO-ERROR.
            IF jsonInput:Has("codRefer") THEN
                ASSIGN cCodRefer = jsonInput:GetCharacter("codRefer") NO-ERROR.
            IF jsonInput:Has("nrContagem") THEN
                ASSIGN iNrContagem = jsonInput:GetInteger("nrContagem") NO-ERROR.
            IF jsonInput:Has("codUsuario") THEN
                ASSIGN cUsuario = jsonInput:GetCharacter("codUsuario") NO-ERROR.

            IF jsonInput:Has("dtSaldo") THEN DO:
                ASSIGN cDtSaldo = TRIM(jsonInput:GetCharacter("dtSaldo")) NO-ERROR.
                IF cDtSaldo = ? THEN ASSIGN cDtSaldo = "".
                IF LENGTH(cDtSaldo) >= 10 AND SUBSTRING(cDtSaldo, 5, 1) = "-" THEN DO:
                    ASSIGN iAno = INT(SUBSTRING(cDtSaldo, 1, 4))
                           iMes = INT(SUBSTRING(cDtSaldo, 6, 2))
                           iDia = INT(SUBSTRING(cDtSaldo, 9, 2)) NO-ERROR.
                    ASSIGN dtSaldo = DATE(iMes, iDia, iAno) NO-ERROR.
                END.
                ELSE IF LENGTH(cDtSaldo) >= 10 AND SUBSTRING(cDtSaldo, 3, 1) = "/" THEN DO:
                    ASSIGN iDia = INT(SUBSTRING(cDtSaldo, 1, 2))
                           iMes = INT(SUBSTRING(cDtSaldo, 4, 2))
                           iAno = INT(SUBSTRING(cDtSaldo, 7, 4)) NO-ERROR.
                    ASSIGN dtSaldo = DATE(iMes, iDia, iAno) NO-ERROR.
                END.
                ELSE DO:
                    ASSIGN dtSaldo = jsonInput:GetDate("dtSaldo") NO-ERROR.
                END.
            END.
        END.

        ASSIGN c-ep-codigo = (IF c-ep-codigo = ? THEN "" ELSE TRIM(c-ep-codigo))
               cCodEstab   = (IF cCodEstab   = ? THEN "" ELSE TRIM(cCodEstab))
               cItCodigo   = (IF cItCodigo   = ? THEN "" ELSE TRIM(cItCodigo))
               cCodDepos   = (IF cCodDepos   = ? THEN "" ELSE TRIM(cCodDepos))
               cCodLocaliz = (IF cCodLocaliz = ? THEN "" ELSE TRIM(cCodLocaliz))
               cLote       = (IF cLote       = ? THEN "" ELSE TRIM(cLote))
               cCodRefer   = (IF cCodRefer   = ? THEN "" ELSE TRIM(cCodRefer))
               cUsuario    = (IF cUsuario    = ? THEN "" ELSE TRIM(cUsuario)).

        IF lApenasPendentes = ? THEN ASSIGN lApenasPendentes = NO.
        IF iNrContagem = 0 OR iNrContagem = ? THEN ASSIGN iNrContagem = 1.
        IF iChunk <= 0 OR iChunk = ? THEN ASSIGN iChunk = 1.
        IF iPageSize < 0 OR iPageSize = ? THEN ASSIGN iPageSize = 0.
        IF iLastNrFicha < 0 OR iLastNrFicha = ? THEN ASSIGN iLastNrFicha = 0.

        IF dtSaldo <> ? THEN
            ASSIGN dDtIni = dtSaldo
                   dDtFim = dtSaldo.
        IF cCodEstab <> "" THEN
            ASSIGN cEstabIni = cCodEstab
                   cEstabFim = cCodEstab.
        IF cCodDepos <> "" THEN
            ASSIGN cDeposIni = cCodDepos
                   cDeposFim = cCodDepos.

        FIND FIRST param-estoq NO-LOCK NO-ERROR.

        IF c-ep-codigo <> "" THEN
            FIND FIRST fmsc-inventario NO-LOCK
                 WHERE fmsc-inventario.ep-codigo = c-ep-codigo
                   AND fmsc-inventario.dt-saldo  = dtSaldo NO-ERROR.
        ELSE
            FIND FIRST fmsc-inventario NO-LOCK
                 WHERE fmsc-inventario.dt-saldo = dtSaldo NO-ERROR.

        IF AVAIL fmsc-inventario THEN DO:
            ASSIGN lPermMesmoUsuario = fmsc-inventario.perm-contg-usuar-ficha.
            IF fmsc-inventario.nr-contag-ativa > 0 THEN
                ASSIGN iNrContagAtiva = fmsc-inventario.nr-contag-ativa.
        END.

        ASSIGN oJsonArray  = NEW JsonArray()
               oJsonOutput = NEW JsonObject().

        FOR EACH inventario NO-LOCK
           WHERE inventario.dt-saldo    >= dDtIni
             AND inventario.dt-saldo    <= dDtFim
             AND inventario.cod-estabel >= cEstabIni
             AND inventario.cod-estabel <= cEstabFim
             AND inventario.cod-depos   >= cDeposIni
             AND inventario.cod-depos   <= cDeposFim
             AND inventario.nr-ficha     > iLastNrFicha
             AND inventario.situacao    <> 3
              BY inventario.nr-ficha:

            /* 1. Filtros opcionais baratos antes de buscar tabelas auxiliares */
            IF cItCodigo   <> "" AND inventario.it-codigo   <> cItCodigo   THEN NEXT.
            IF cCodLocaliz <> "" AND inventario.cod-localiz <> cCodLocaliz THEN NEXT.
            IF cLote       <> "" AND inventario.lote        <> cLote       THEN NEXT.
            IF cCodRefer   <> "" AND inventario.cod-refer   <> cCodRefer   THEN NEXT.

            IF lApenasPendentes THEN DO:
                IF iNrContagem = 1 AND inventario.val-apurado[1] <> ? THEN NEXT.
                IF iNrContagem = 2 AND inventario.val-apurado[2] <> ? THEN NEXT.
                IF iNrContagem = 3 AND inventario.val-apurado[3] <> ? THEN NEXT.
            END.

            /* 2. Regras de elegibilidade da rodada antes de fazer JOIN/IO */
            IF iNrContagem > 1 THEN DO:
                /* Se contagem 1, 2 e 3 sao iguais, nao nulas e situacao = 4, inventario da ficha esta concluido */
                IF inventario.situacao = 4
                   AND inventario.val-apurado[1] <> ?
                   AND inventario.val-apurado[2] <> ?
                   AND inventario.val-apurado[3] <> ?
                   AND inventario.val-apurado[2] = inventario.val-apurado[1]
                   AND inventario.val-apurado[3] = inventario.val-apurado[1] THEN
                    NEXT.

                /* Se nao tem fmsc-inventario ativa e cons-invent = 1 e contagem 1 igual saldo estoque */
                IF NOT AVAIL fmsc-inventario AND AVAIL param-estoq AND param-estoq.cons-invent = 1 AND inventario.val-apurado[1] = inventario.qtidade-atu THEN
                    NEXT.

                /* Segregacao por usuario (somente se fmsc-inventario nao permitir mesmo usuario) */
                IF NOT lPermMesmoUsuario AND cUsuario <> "" THEN DO:
                    IF iNrContagem = 2 AND inventario.cod-confte-contag-1 = cUsuario THEN
                        NEXT.
                    IF iNrContagem = 3 AND (inventario.cod-confte-contag-1 = cUsuario OR inventario.cod-confte-contag-2 = cUsuario) THEN
                        NEXT.
                END.
            END.

            IF iNrContagem > 2 AND NOT AVAIL fmsc-inventario AND inventario.val-apurado[1] <> ? AND inventario.val-apurado[2] <> ? AND inventario.val-apurado[1] = inventario.val-apurado[2] THEN
                NEXT.

            /* 3. Preserva inner join com ITEM */
            FIND FIRST ITEM OF inventario NO-LOCK NO-ERROR.
            IF NOT AVAILABLE ITEM THEN NEXT.

            /* 4. Controle de paginacao */
            ASSIGN iCount = iCount + 1.
            IF iPageSize > 0 AND iCount > iPageSize THEN DO:
                ASSIGN lHasMore = YES.
                LEAVE.
            END.
            ASSIGN iNextLastNrFicha = inventario.nr-ficha.

            /* 5. Lookup cacheado de deposito */
            FIND FIRST tt-dep-cache
                 WHERE tt-dep-cache.cod-depos = inventario.cod-depos NO-ERROR.
            IF NOT AVAIL tt-dep-cache THEN DO:
                FIND FIRST deposito OF inventario NO-LOCK NO-ERROR.
                CREATE tt-dep-cache.
                ASSIGN tt-dep-cache.cod-depos = inventario.cod-depos
                       tt-dep-cache.nome      = (IF AVAIL deposito THEN fn-free-accent(deposito.nome) ELSE inventario.cod-depos).
            END.
            ASSIGN cNomeDepos = tt-dep-cache.nome.

            /* 6. Lookup cacheado de localizacao (somente quando preenchida) */
            ASSIGN cDescLocaliz = "".
            IF inventario.cod-localiz <> "" THEN DO:
                FIND FIRST tt-loc-cache
                     WHERE tt-loc-cache.cod-estabel = inventario.cod-estabel
                       AND tt-loc-cache.cod-depos   = inventario.cod-depos
                       AND tt-loc-cache.cod-localiz = inventario.cod-localiz NO-ERROR.
                IF NOT AVAIL tt-loc-cache THEN DO:
                    FIND FIRST cademp.localizacao NO-LOCK
                         WHERE localizacao.cod-estabel = inventario.cod-estabel
                           AND localizacao.cod-depos   = inventario.cod-depos
                           AND localizacao.cod-localiz = inventario.cod-localiz NO-ERROR.
                    CREATE tt-loc-cache.
                    ASSIGN tt-loc-cache.cod-estabel = inventario.cod-estabel
                           tt-loc-cache.cod-depos   = inventario.cod-depos
                           tt-loc-cache.cod-localiz = inventario.cod-localiz
                           tt-loc-cache.descricao   = (IF AVAIL localizacao THEN fn-free-accent(localizacao.descricao) ELSE "").
                END.
                ASSIGN cDescLocaliz = tt-loc-cache.descricao.
            END.

            /* 7. Lookup de validade de lote (somente quando lote preenchido) */
            ASSIGN dDtValiLote = 12/31/9999.
            IF inventario.lote <> "" THEN DO:
                FIND FIRST saldo-estoq OF inventario NO-LOCK NO-ERROR.
                IF AVAIL saldo-estoq AND saldo-estoq.dt-vali-lote <> ? THEN
                    ASSIGN dDtValiLote = saldo-estoq.dt-vali-lote.
            END.

            ASSIGN l-existe-reg = YES.

            ASSIGN cDscSit = ''.
            CASE inventario.situacao:
                WHEN 1 THEN cDscSit = 'Atualiza'.
                WHEN 2 THEN cDscSit = 'Nao Atualiza'.
                WHEN 3 THEN cDscSit = 'Inventario OK'.
                WHEN 4 THEN cDscSit = 'OK p/Inventario'.
            END CASE.

            oJsonOutput = NEW JsonObject().
            oJsonOutput:ADD("codEmpresa",       c-ep-codigo).
            oJsonOutput:ADD("nrFicha",          inventario.nr-ficha).
            oJsonOutput:ADD("dtSaldo",          inventario.dt-saldo).
            oJsonOutput:ADD("codEstabel",       inventario.cod-estabel).
            oJsonOutput:ADD("codDepos",         inventario.cod-depos).
            oJsonOutput:ADD("codLocaliz",       inventario.cod-localiz).
            oJsonOutput:ADD("lote",             inventario.lote).
            oJsonOutput:ADD("codRefer",         inventario.cod-refer).
            oJsonOutput:ADD("itCodigo",         inventario.it-codigo).
            oJsonOutput:ADD("qtApurada",        inventario.val-apurado[iNrContagem]).
            oJsonOutput:ADD("valApurado1",      inventario.val-apurado[1]).
            oJsonOutput:ADD("valApurado2",      inventario.val-apurado[2]).
            oJsonOutput:ADD("valApurado3",      inventario.val-apurado[3]).
            oJsonOutput:ADD("codConfteContag1", inventario.cod-confte-contag-1).
            oJsonOutput:ADD("codConfteContag2", inventario.cod-confte-contag-2).
            oJsonOutput:ADD("codConfteContag3", inventario.cod-confte-contag-3).
            oJsonOutput:ADD("nrContagem",       iNrContagem).
            oJsonOutput:ADD("situacao",         inventario.situacao).
            oJsonOutput:ADD("descItem",         (IF AVAIL ITEM THEN fn-free-accent(ITEM.desc-item) ELSE inventario.it-codigo)).
            oJsonOutput:ADD("cdnAgrup",         inventario.cdn-agrup).
            oJsonOutput:ADD("nomeDepos",        cNomeDepos).
            oJsonOutput:ADD("descLocaliz",      cDescLocaliz).
            oJsonOutput:ADD("dtValiLote",       dDtValiLote).
            oJsonOutput:ADD("dscSituacao",      cDscSit).
            oJsonOutput:ADD("un",               (IF AVAIL ITEM THEN ITEM.un ELSE "UN")).

            oJsonArray:ADD(oJsonOutput).
        END.

        IF iPageSize > 0 THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD("chunk",       iChunk).
            jsonOutput:ADD("pageSize",    iPageSize).
            jsonOutput:ADD("total",       oJsonArray:LENGTH).
            jsonOutput:ADD("hasMore",     lHasMore).
            jsonOutput:ADD("hasNext",     lHasMore).
            jsonOutput:ADD("lastNrFicha", iNextLastNrFicha).
            jsonOutput:ADD("items",       oJsonArray).
        END.
        ELSE DO:
            jsonOutput = JsonAPIResponseBuilder:OK(oJsonArray, FALSE).
        END.

    END. /* bloco */

    RETURN 'OK':U.

    CATCH erro AS Progress.Lang.Error:
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD("detailedMessage", erro:GetMessage(1)).
        jsonOutput:ADD("code",            "17006").
        jsonOutput:ADD("message",         erro:GetMessage(1)).
        jsonOutput:ADD("type",            "ERROR").
    END.

END PROCEDURE.
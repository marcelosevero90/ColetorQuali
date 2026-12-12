/*------------------------------------------------------------------------
  Programa  : fcNotificaPush.p
  Objetivo  : RPW de envio de Push Notifications (MLA e Avaliacao de Credito)
              para o Coletor Quali multi-cliente (FCM via Gateway HTTPS).
  Observacao: Compilar no servidor Progress 12 apos carregar fmsc-push-notific.df.
------------------------------------------------------------------------*/

USING Progress.Json.ObjectModel.JsonObject.
USING Progress.Json.ObjectModel.JsonArray.
USING Progress.Json.ObjectModel.ObjectModelParser.
USING OpenEdge.Core.String.
USING OpenEdge.Net.URI.
USING OpenEdge.Net.HTTP.IHttpClient.
USING OpenEdge.Net.HTTP.IHttpClientLibrary.
USING OpenEdge.Net.HTTP.IHttpRequest.
USING OpenEdge.Net.HTTP.IHttpResponse.
USING OpenEdge.Net.HTTP.ClientBuilder.
USING OpenEdge.Net.HTTP.RequestBuilder.
USING OpenEdge.Net.HTTP.lib.ClientLibraryBuilder.

{include/i-freeac.i}

/* =====================================================================
   PARAMETROS DE CONFIGURACAO DO CLIENTE / ALIAS (AJUSTAR POR AMBIENTE)
   ===================================================================== */
DEFINE VARIABLE c-alias          AS CHARACTER NO-UNDO INITIAL "teste".
DEFINE VARIABLE c-scheme-gateway AS CHARACTER NO-UNDO INITIAL "https".
DEFINE VARIABLE c-host-gateway   AS CHARACTER NO-UNDO INITIAL "coletorquali.vercel.app".
DEFINE VARIABLE i-port-gateway   AS INTEGER   NO-UNDO INITIAL 443.
DEFINE VARIABLE c-path-gateway   AS CHARACTER NO-UNDO INITIAL "/api/push/send".
DEFINE VARIABLE c-push-secret    AS CHARACTER NO-UNDO INITIAL "quali-push-teste-2026".
DEFINE VARIABLE c-cod-estabel    AS CHARACTER NO-UNDO INITIAL "".
DEFINE VARIABLE i-dias-retro     AS INTEGER   NO-UNDO INITIAL 30.
DEFINE VARIABLE i-lote-max       AS INTEGER   NO-UNDO INITIAL 50.
DEFINE VARIABLE l-envia-mla      AS LOGICAL   NO-UNDO INITIAL YES.
DEFINE VARIABLE l-envia-credito  AS LOGICAL   NO-UNDO INITIAL YES.

DEFINE TEMP-TABLE tt-push-envio NO-UNDO
    FIELD cod-modulo   AS CHARACTER
    FIELD chave-doc    AS CHARACTER
    FIELD cod-usuar    AS CHARACTER
    FIELD ep-codigo    AS CHARACTER
    FIELD cod-estabel  AS CHARACTER
    FIELD titulo       AS CHARACTER
    FIELD mensagem     AS CHARACTER
    FIELD nr-trans     AS INTEGER
    FIELD nr-pedcli    AS CHARACTER
    FIELD nome-abrev   AS CHARACTER
    FIELD valor-doc    AS DECIMAL
    FIELD status-envio AS CHARACTER
    FIELD http-status  AS INTEGER
    FIELD retorno-api  AS CHARACTER
    INDEX idx-pk IS UNIQUE PRIMARY cod-modulo chave-doc cod-usuar.

DEFINE TEMP-TABLE tt-lote NO-UNDO LIKE tt-push-envio.

/* =====================================================================
   BLOCO PRINCIPAL DE EXECUCAO (COMPATIVEL COM RPW OU RUN DIRETO)
   ===================================================================== */
EMPTY TEMP-TABLE tt-push-envio.

IF l-envia-mla THEN
    RUN pi-coletar-mla.

IF l-envia-credito THEN
    RUN pi-coletar-credito.

IF CAN-FIND(FIRST tt-push-envio) THEN
    RUN pi-processar-lotes.

RETURN "OK":U.

/* =====================================================================
   COLETA PENDENCIAS MLA (TITULAR + APROVADOR ALTERNATIVO ATIVO)
   ===================================================================== */
PROCEDURE pi-coletar-mla:
    DEFINE VARIABLE c-tip-doc AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-tit     AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-msg     AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-chave   AS CHARACTER NO-UNDO.

    FOR EACH mla-doc-pend-aprov NO-LOCK
        WHERE mla-doc-pend-aprov.ind-situacao = 1
          AND mla-doc-pend-aprov.dt-geracao  >= (TODAY - i-dias-retro)
          AND (IF c-cod-estabel <> "" THEN mla-doc-pend-aprov.cod-estabel = c-cod-estabel ELSE TRUE):

        FIND FIRST mla-tipo-doc-aprov NO-LOCK
            WHERE mla-tipo-doc-aprov.cod-tip-doc = mla-doc-pend-aprov.cod-Tip-Doc
            NO-ERROR.
        ASSIGN c-tip-doc = (IF AVAIL mla-tipo-doc-aprov THEN TRIM(fn-free-accent(mla-tipo-doc-aprov.des-tip-doc)) ELSE "Documento MLA")
               c-chave   = STRING(mla-doc-pend-aprov.nr-trans).

        /* 1. Aprovador Titular */
        RUN pi-validar-e-enfileirar-mla (
            INPUT mla-doc-pend-aprov.cod-usuar,
            INPUT mla-doc-pend-aprov.ep-codigo,
            INPUT mla-doc-pend-aprov.cod-estabel,
            INPUT mla-doc-pend-aprov.cod-Tip-Doc,
            INPUT c-chave,
            INPUT mla-doc-pend-aprov.nr-trans,
            INPUT mla-doc-pend-aprov.valor-doc,
            INPUT "MLA: Nova Aprovacao Pendente",
            INPUT SUBSTITUTE("&1 #&2 | Doc: &3 | Valor: &4",
                             c-tip-doc,
                             mla-doc-pend-aprov.nr-trans,
                             TRIM(fn-free-accent(mla-doc-pend-aprov.chave-doc)),
                             TRIM(STRING(mla-doc-pend-aprov.valor-doc, "->>>,>>>,>>9.99")))
        ).

        /* 2. Aprovadores Alternativos Vigentes */
        FOR EACH mla-usuar-aprov-altern NO-LOCK
            WHERE mla-usuar-aprov-altern.cod-usuar    = mla-doc-pend-aprov.cod-usuar
              AND mla-usuar-aprov-altern.validade-ini <= TODAY
              AND mla-usuar-aprov-altern.validade-fim >= TODAY:

            IF mla-usuar-aprov-altern.cod-usuar-altern = mla-doc-pend-aprov.cod-usuar THEN NEXT.

            ASSIGN c-tit = "MLA (Alternativo): Nova Aprovacao"
                   c-msg = SUBSTITUTE("&1 #&2 (Titular: &3) | Valor: &4",
                                      c-tip-doc,
                                      mla-doc-pend-aprov.nr-trans,
                                      mla-doc-pend-aprov.cod-usuar,
                                      TRIM(STRING(mla-doc-pend-aprov.valor-doc, "->>>,>>>,>>9.99"))).

            RUN pi-validar-e-enfileirar-mla (
                INPUT mla-usuar-aprov-altern.cod-usuar-altern,
                INPUT mla-doc-pend-aprov.ep-codigo,
                INPUT mla-doc-pend-aprov.cod-estabel,
                INPUT mla-doc-pend-aprov.cod-Tip-Doc,
                INPUT c-chave,
                INPUT mla-doc-pend-aprov.nr-trans,
                INPUT mla-doc-pend-aprov.valor-doc,
                INPUT c-tit,
                INPUT c-msg
            ).
        END.
    END.
END PROCEDURE.

PROCEDURE pi-validar-e-enfileirar-mla:
    DEFINE INPUT PARAMETER p-cod-usuar   AS CHARACTER NO-UNDO.
    DEFINE INPUT PARAMETER p-ep-codigo   AS CHARACTER NO-UNDO.
    DEFINE INPUT PARAMETER p-cod-estabel AS CHARACTER NO-UNDO.
    DEFINE INPUT PARAMETER p-cod-tip-doc AS INTEGER   NO-UNDO.
    DEFINE INPUT PARAMETER p-chave-doc   AS CHARACTER NO-UNDO.
    DEFINE INPUT PARAMETER p-nr-trans    AS INTEGER   NO-UNDO.
    DEFINE INPUT PARAMETER p-valor-doc   AS DECIMAL   NO-UNDO.
    DEFINE INPUT PARAMETER p-titulo      AS CHARACTER NO-UNDO.
    DEFINE INPUT PARAMETER p-mensagem    AS CHARACTER NO-UNDO.

    DEFINE VARIABLE c-usuar-norm AS CHARACTER NO-UNDO.

    ASSIGN c-usuar-norm = LC(TRIM(p-cod-usuar)).
    IF c-usuar-norm = "" THEN RETURN.

    /* Usuario deve estar habilitado no Coletor com permissao Compras -> MLA */
    FIND FIRST fmsc-usuar-mestre NO-LOCK
        WHERE fmsc-usuar-mestre.cod-usuario         = p-cod-usuar
          AND (fmsc-usuar-mestre.ep-codigo          = p-ep-codigo OR fmsc-usuar-mestre.ep-codigo = "")
          AND fmsc-usuar-mestre.l-compras           = YES
          AND fmsc-usuar-mestre.l-permis-compras[1] = YES
        NO-ERROR.
    IF NOT AVAIL fmsc-usuar-mestre THEN RETURN.

    /* Permissoes MLA do documento */
    FIND FIRST mla-usuar-aprov NO-LOCK
        WHERE mla-usuar-aprov.cod-usuar = p-cod-usuar
        NO-ERROR.
    IF AVAIL mla-usuar-aprov THEN DO:
        FIND FIRST mla-perm-aprov NO-LOCK
            WHERE mla-perm-aprov.ep-codigo    = p-ep-codigo
              AND mla-perm-aprov.cod-estabel  = p-cod-estabel
              AND mla-perm-aprov.cod-usuar    = p-cod-usuar
              AND mla-perm-aprov.cod-tip-doc  = p-cod-tip-doc
              AND mla-perm-aprov.validade-ini <= TODAY
              AND mla-perm-aprov.validade-fim >= TODAY
            NO-ERROR.
        IF NOT AVAIL mla-perm-aprov THEN RETURN.
    END.

    /* Deduplicacao na tabela de log do banco Progress */
    IF CAN-FIND(FIRST fmsc-push-notific NO-LOCK
                WHERE fmsc-push-notific.cod-modulo   = "MLA"
                  AND fmsc-push-notific.chave-doc    = p-chave-doc
                  AND fmsc-push-notific.cod-usuar    = c-usuar-norm
                  AND fmsc-push-notific.status-envio = "ENVIADO") THEN
        RETURN.

    IF CAN-FIND(FIRST tt-push-envio
                WHERE tt-push-envio.cod-modulo = "MLA"
                  AND tt-push-envio.chave-doc  = p-chave-doc
                  AND tt-push-envio.cod-usuar  = c-usuar-norm) THEN
        RETURN.

    CREATE tt-push-envio.
    ASSIGN tt-push-envio.cod-modulo  = "MLA"
           tt-push-envio.chave-doc   = p-chave-doc
           tt-push-envio.cod-usuar   = c-usuar-norm
           tt-push-envio.ep-codigo   = p-ep-codigo
           tt-push-envio.cod-estabel = p-cod-estabel
           tt-push-envio.titulo      = SUBSTRING(p-titulo, 1, 120)
           tt-push-envio.mensagem    = SUBSTRING(p-mensagem, 1, 300)
           tt-push-envio.nr-trans    = p-nr-trans
           tt-push-envio.nr-pedcli   = ""
           tt-push-envio.nome-abrev  = ""
           tt-push-envio.valor-doc   = p-valor-doc.
END PROCEDURE.

/* =====================================================================
   COLETA PENDENCIAS DE AVALIACAO DE CREDITO (PEDIDOS DE VENDA)
   ===================================================================== */
PROCEDURE pi-coletar-credito:
    DEFINE VARIABLE c-chave      AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-ep         AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-usuar-norm AS CHARACTER NO-UNDO.
    DEFINE VARIABLE c-msg        AS CHARACTER NO-UNDO.

    FOR EACH ped-venda NO-LOCK
        WHERE ped-venda.dt-implant    >= (TODAY - i-dias-retro)
          AND ped-venda.cod-sit-ped   < 4
          AND (ped-venda.cod-sit-aval = 1 OR ped-venda.cod-sit-aval > 4)
          AND ped-venda.vl-liq-abe    > 0
          AND (IF c-cod-estabel <> "" THEN ped-venda.cod-estabel = c-cod-estabel ELSE TRUE),
        FIRST emitente NO-LOCK
        WHERE emitente.nome-abrev = ped-venda.nome-abrev:

        FIND FIRST estabelec NO-LOCK
            WHERE estabelec.cod-estabel = ped-venda.cod-estabel
            NO-ERROR.
        ASSIGN c-ep    = (IF AVAIL estabelec THEN estabelec.ep-codigo ELSE "")
               c-chave = TRIM(ped-venda.nome-abrev) + "|" + TRIM(ped-venda.nr-pedcli)
               c-msg   = SUBSTITUTE("Pedido &1 | Cliente: &2 | Valor: R$ &3",
                                    TRIM(ped-venda.nr-pedcli),
                                    TRIM(fn-free-accent(emitente.nome-emit)),
                                    TRIM(STRING(ped-venda.vl-liq-abe, "->>>,>>>,>>9.99"))).

        FOR EACH fmsc-usuar-mestre NO-LOCK
            WHERE fmsc-usuar-mestre.l-credito           = YES
              AND fmsc-usuar-mestre.l-permis-credito[1] = YES
              AND (IF c-ep <> "" THEN (fmsc-usuar-mestre.ep-codigo = c-ep OR fmsc-usuar-mestre.ep-codigo = "") ELSE TRUE):

            ASSIGN c-usuar-norm = LC(TRIM(fmsc-usuar-mestre.cod-usuario)).
            IF c-usuar-norm = "" THEN NEXT.

            IF CAN-FIND(FIRST fmsc-push-notific NO-LOCK
                        WHERE fmsc-push-notific.cod-modulo   = "CREDITO"
                          AND fmsc-push-notific.chave-doc    = c-chave
                          AND fmsc-push-notific.cod-usuar    = c-usuar-norm
                          AND fmsc-push-notific.status-envio = "ENVIADO") THEN
                NEXT.

            IF CAN-FIND(FIRST tt-push-envio
                        WHERE tt-push-envio.cod-modulo = "CREDITO"
                          AND tt-push-envio.chave-doc  = c-chave
                          AND tt-push-envio.cod-usuar  = c-usuar-norm) THEN
                NEXT.

            CREATE tt-push-envio.
            ASSIGN tt-push-envio.cod-modulo  = "CREDITO"
                   tt-push-envio.chave-doc   = c-chave
                   tt-push-envio.cod-usuar   = c-usuar-norm
                   tt-push-envio.ep-codigo   = c-ep
                   tt-push-envio.cod-estabel = ped-venda.cod-estabel
                   tt-push-envio.titulo      = "Credito: Novo Pedido para Avaliacao"
                   tt-push-envio.mensagem    = SUBSTRING(c-msg, 1, 300)
                   tt-push-envio.nr-trans    = 0
                   tt-push-envio.nr-pedcli   = ped-venda.nr-pedcli
                   tt-push-envio.nome-abrev  = ped-venda.nome-abrev
                   tt-push-envio.valor-doc   = ped-venda.vl-liq-abe.
        END.
    END.
END PROCEDURE.

/* =====================================================================
   ENVIO HTTP EM LOTES E GRAVACAO DO LOG fmsc-push-notific
   ===================================================================== */
PROCEDURE pi-processar-lotes:
    DEFINE VARIABLE i-qtd AS INTEGER NO-UNDO.

    EMPTY TEMP-TABLE tt-lote.
    ASSIGN i-qtd = 0.

    FOR EACH tt-push-envio:
        CREATE tt-lote.
        BUFFER-COPY tt-push-envio TO tt-lote.
        ASSIGN i-qtd = i-qtd + 1.

        IF i-qtd >= i-lote-max THEN DO:
            RUN pi-enviar-lote.
            EMPTY TEMP-TABLE tt-lote.
            ASSIGN i-qtd = 0.
        END.
    END.

    IF CAN-FIND(FIRST tt-lote) THEN
        RUN pi-enviar-lote.
END PROCEDURE.

PROCEDURE pi-enviar-lote:
    DEFINE VARIABLE oClient       AS IHttpClient        NO-UNDO.
    DEFINE VARIABLE oLib          AS IHttpClientLibrary NO-UNDO.
    DEFINE VARIABLE oUri          AS URI                NO-UNDO.
    DEFINE VARIABLE oRequest      AS IHttpRequest       NO-UNDO.
    DEFINE VARIABLE oResponse     AS IHttpResponse      NO-UNDO.
    DEFINE VARIABLE oBody         AS JsonObject         NO-UNDO.
    DEFINE VARIABLE aNotifs       AS JsonArray          NO-UNDO.
    DEFINE VARIABLE oItem         AS JsonObject         NO-UNDO.
    DEFINE VARIABLE oRespJson     AS JsonObject         NO-UNDO.
    DEFINE VARIABLE aResultados   AS JsonArray          NO-UNDO.
    DEFINE VARIABLE oResItem      AS JsonObject         NO-UNDO.
    DEFINE VARIABLE iCont         AS INTEGER            NO-UNDO.
    DEFINE VARIABLE iStatusHttp   AS INTEGER            NO-UNDO.
    DEFINE VARIABLE cRespText     AS CHARACTER          NO-UNDO.
    DEFINE VARIABLE cResModulo    AS CHARACTER          NO-UNDO.
    DEFINE VARIABLE cResChave     AS CHARACTER          NO-UNDO.
    DEFINE VARIABLE cResUsuar     AS CHARACTER          NO-UNDO.
    DEFINE VARIABLE cResStatus    AS CHARACTER          NO-UNDO.
    DEFINE VARIABLE cResDetalhe   AS CHARACTER          NO-UNDO.

    ASSIGN aNotifs = NEW JsonArray()
           oBody   = NEW JsonObject().

    FOR EACH tt-lote:
        ASSIGN tt-lote.status-envio = "ERRO"
               tt-lote.http-status  = 0
               tt-lote.retorno-api  = "".

        oItem = NEW JsonObject().
        oItem:ADD("modulo",     tt-lote.cod-modulo).
        oItem:ADD("chaveDoc",   tt-lote.chave-doc).
        oItem:ADD("codUsuario", tt-lote.cod-usuar).
        oItem:ADD("codEmpresa", tt-lote.ep-codigo).
        oItem:ADD("codEstabel", tt-lote.cod-estabel).
        oItem:ADD("titulo",     tt-lote.titulo).
        oItem:ADD("mensagem",   tt-lote.mensagem).
        oItem:ADD("nrTrans",    tt-lote.nr-trans).
        oItem:ADD("nrPedCli",   tt-lote.nr-pedcli).
        oItem:ADD("nomeAbrev",  tt-lote.nome-abrev).
        oItem:ADD("valorDoc",   tt-lote.valor-doc).
        aNotifs:ADD(oItem).
    END.

    oBody:ADD("alias",        c-alias).
    oBody:ADD("notificacoes", aNotifs).

    DO ON ERROR UNDO, LEAVE:
        ASSIGN oUri = NEW URI(c-scheme-gateway, c-host-gateway).
        IF i-port-gateway > 0 THEN
            ASSIGN oUri:Port = i-port-gateway.
        ASSIGN oUri:Path = c-path-gateway.

        IF c-scheme-gateway = "https" THEN
            ASSIGN oLib = ClientLibraryBuilder:Build()
                              :sslVerifyHost(NO)
                              :ServerNameIndicator(c-host-gateway)
                              :LIBRARY
                   oClient = ClientBuilder:Build():UsingLibrary(oLib):Client.
        ELSE
            ASSIGN oClient = ClientBuilder:Build():Client.

        ASSIGN oRequest = RequestBuilder:POST(oUri, oBody)
                              :AddHeader("x-push-secret", c-push-secret)
                              :ContentType("application/json")
                              :AcceptJson()
                              :Request
               oResponse   = oClient:Execute(oRequest)
               iStatusHttp = oResponse:StatusCode.

        FOR EACH tt-lote:
            ASSIGN tt-lote.http-status = iStatusHttp.
        END.

        IF TYPE-OF(oResponse:Entity, JsonObject) THEN DO:
            ASSIGN oRespJson = CAST(oResponse:Entity, JsonObject).
            IF oRespJson:Has("resultados") AND NOT oRespJson:IsNull("resultados") THEN DO:
                ASSIGN aResultados = oRespJson:GetJsonArray("resultados") NO-ERROR.
                IF VALID-OBJECT(aResultados) THEN DO:
                    DO iCont = 1 TO aResultados:LENGTH:
                        ASSIGN oResItem    = aResultados:GetJsonObject(iCont)
                               cResModulo  = (IF oResItem:Has("modulo")     AND NOT oResItem:IsNull("modulo")     THEN oResItem:GetCharacter("modulo")     ELSE "")
                               cResChave   = (IF oResItem:Has("chaveDoc")   AND NOT oResItem:IsNull("chaveDoc")   THEN oResItem:GetCharacter("chaveDoc")   ELSE "")
                               cResUsuar   = (IF oResItem:Has("codUsuario") AND NOT oResItem:IsNull("codUsuario") THEN LC(TRIM(oResItem:GetCharacter("codUsuario"))) ELSE "")
                               cResStatus  = (IF oResItem:Has("status")     AND NOT oResItem:IsNull("status")     THEN oResItem:GetCharacter("status")     ELSE "ERRO")
                               cResDetalhe = (IF oResItem:Has("detalhe")    AND NOT oResItem:IsNull("detalhe")    THEN oResItem:GetCharacter("detalhe")    ELSE "").

                        FIND FIRST tt-lote
                            WHERE tt-lote.cod-modulo = cResModulo
                              AND tt-lote.chave-doc  = cResChave
                              AND tt-lote.cod-usuar  = cResUsuar
                            NO-ERROR.
                        IF AVAIL tt-lote THEN
                            ASSIGN tt-lote.status-envio = SUBSTRING(cResStatus, 1, 20)
                                   tt-lote.retorno-api  = SUBSTRING(cResDetalhe, 1, 300).
                    END.
                END.
            END.
            ELSE IF oRespJson:Has("mensagem") AND NOT oRespJson:IsNull("mensagem") THEN DO:
                ASSIGN cRespText = oRespJson:GetCharacter("mensagem") NO-ERROR.
                FOR EACH tt-lote:
                    ASSIGN tt-lote.retorno-api = SUBSTRING(cRespText, 1, 300).
                END.
            END.
        END.

        CATCH erro AS Progress.Lang.Error:
            ASSIGN cRespText = erro:GetMessage(1).
            FOR EACH tt-lote:
                ASSIGN tt-lote.status-envio = "ERRO"
                       tt-lote.retorno-api  = SUBSTRING(cRespText, 1, 300).
            END.
        END CATCH.
    END.

    IF VALID-OBJECT(oClient)   THEN DELETE OBJECT oClient   NO-ERROR.
    IF VALID-OBJECT(oRequest)  THEN DELETE OBJECT oRequest  NO-ERROR.
    IF VALID-OBJECT(oResponse) THEN DELETE OBJECT oResponse NO-ERROR.

    RUN pi-gravar-log.
END PROCEDURE.

PROCEDURE pi-gravar-log:
    DEFINE VARIABLE c-hora AS CHARACTER NO-UNDO.

    ASSIGN c-hora = STRING(TIME, "HH:MM:SS").

    FOR EACH tt-lote:
        DO TRANSACTION ON ERROR UNDO, LEAVE:
            FIND FIRST fmsc-push-notific
                WHERE fmsc-push-notific.cod-modulo = tt-lote.cod-modulo
                  AND fmsc-push-notific.chave-doc  = tt-lote.chave-doc
                  AND fmsc-push-notific.cod-usuar  = tt-lote.cod-usuar
                EXCLUSIVE-LOCK NO-WAIT NO-ERROR.

            IF LOCKED fmsc-push-notific THEN UNDO, LEAVE.

            IF NOT AVAIL fmsc-push-notific THEN DO:
                CREATE fmsc-push-notific.
                ASSIGN fmsc-push-notific.num-seq    = NEXT-VALUE(seq-fmsc-push)
                       fmsc-push-notific.cod-modulo = tt-lote.cod-modulo
                       fmsc-push-notific.chave-doc  = tt-lote.chave-doc
                       fmsc-push-notific.cod-usuar  = tt-lote.cod-usuar.
            END.

            ASSIGN fmsc-push-notific.cod-alias    = c-alias
                   fmsc-push-notific.ep-codigo    = tt-lote.ep-codigo
                   fmsc-push-notific.cod-estabel  = tt-lote.cod-estabel
                   fmsc-push-notific.titulo       = tt-lote.titulo
                   fmsc-push-notific.mensagem     = tt-lote.mensagem
                   fmsc-push-notific.status-envio = tt-lote.status-envio
                   fmsc-push-notific.http-status  = tt-lote.http-status
                   fmsc-push-notific.retorno-api  = tt-lote.retorno-api
                   fmsc-push-notific.dt-envio     = TODAY
                   fmsc-push-notific.hr-envio     = c-hora
                   fmsc-push-notific.dt-hr-envio  = DATETIME(TODAY, MTIME).

            RELEASE fmsc-push-notific NO-ERROR.
        END.
    END.
END PROCEDURE.